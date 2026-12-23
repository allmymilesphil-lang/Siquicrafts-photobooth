import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPendingRestore, DB_FILE } from '../../src/main/services/backupService';
import { createContainer } from '../../src/main/services/container';
import { customizationSchema } from '../../src/shared/schemas/session';
import { hiddenReason } from '../../src/shared/onBooth';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const MIN = 60_000;

function jpeg(extra = 0): string {
  const b = Buffer.alloc(64 + extra);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]);
  b.writeUInt16BE(480, 7);
  b.writeUInt16BE(640, 9);
  return b.toString('base64');
}
function png(w: number, h: number): string {
  const b = Buffer.alloc(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
}

type C = ReturnType<typeof testContainer>;

function strip(c: C) {
  const f = c.templates.listFormats().find((x) => x.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1', orientation: 'portrait', widthPx: f.widthPx, heightPx: f.heightPx, dpi: f.dpi, bleedPx: f.bleedPx, safePx: f.safePx, background: '#FFF9F0',
    layers: [1, 2].map((n) => ({
      id: `p${n}`, name: `Photo ${n}`, type: 'photo' as const, x: 40, y: 40 + n * 460, w: 520, h: 420, rotation: 0, opacity: 1, visible: true, locked: false,
      captureIndex: n, mask: 'rect' as const, cornerRadius: 0, fit: 'cover' as const, placeholderColor: '#E3F6F3'
    }))
  };
  const t = c.templates.save(null, { meta: { name: 'DEMO Strip', description: '', collectionId: null, visibility: 'public' }, formatId: f.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` }, actor);
  c.templates.setStatus(t.id, 'enabled', actor);
  return t;
}

function finished(c: C, templateId: string) {
  const s = c.sessions.start(templateId);
  for (const i of [1, 2]) c.sessions.savePhoto(s.sessionId, i, jpeg());
  c.sessions.complete(s.sessionId, customizationSchema.parse({}), png(600, 1800));
  return s.sessionId;
}

describe('interrupted sessions', () => {
  it('continues with the saved photos and choices', () => {
    const c = testContainer();
    const s = c.sessions.start(strip(c).id);
    expect(c.sessions.interrupted()).toBeNull(); // nothing to continue without a photo
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.saveProgress(s.sessionId, customizationSchema.parse({ filter: 'bw' }));
    expect(c.sessions.interrupted()).toEqual({ sessionId: s.sessionId, photosTaken: 1, photosTotal: 2, paid: false });

    const r = c.sessions.resume(s.sessionId);
    expect(r.session).toEqual(s);
    expect(r.photos.map((p) => p.number)).toEqual([1]);
    expect(r.customization?.filter).toBe('bw');

    c.sessions.savePhoto(s.sessionId, 2, jpeg());
    c.sessions.complete(s.sessionId, r.customization, png(600, 1800));
    expect(c.sessions.interrupted()).toBeNull();
    expect(c.db.get<{ p: unknown }>('SELECT progress_json AS p FROM sessions WHERE id = ?', [s.sessionId])!.p).toBeNull();
  });

  it('is offered for 30 minutes, then cleaned up with its photos', () => {
    const c = testContainer();
    const s = c.sessions.start(strip(c).id);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    const later = (m: number) => new Date(Date.now() + m * MIN);
    expect(c.sessions.interrupted(later(29))).not.toBeNull();
    expect(c.sessions.interrupted(later(31))).toBeNull();
    expect(() => c.sessions.resume(s.sessionId, later(31))).toThrow(/no longer available/);
    expect(c.sessions.purge(later(59)).stale).toBe(0);
    expect(c.sessions.purge(later(61)).stale).toBe(1);
    expect(c.sessions.get(s.sessionId).originals).toEqual([]);
  });

  it('is only offered in the mode it was made in, and not after the guest left', () => {
    const c = testContainer();
    const t = strip(c);
    const s = c.sessions.start(t.id);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    const ev = c.events.create(eventInput(c), actor);
    c.events.setStatus(ev.id, 'active', actor);
    c.mode.set({ mode: 'event', eventId: ev.id }, actor);
    expect(c.sessions.interrupted()).toBeNull();
    c.mode.set({ mode: 'tourist' }, actor);
    expect(c.sessions.interrupted()).not.toBeNull();
    c.sessions.abandon(s.sessionId);
    expect(c.sessions.interrupted()).toBeNull();
    expect(() => c.sessions.saveProgress(s.sessionId, customizationSchema.parse({}))).toThrow(/already ended/);
  });

  it('keeps the first photo until its retake is saved, and leaves no half-written files', () => {
    const c = testContainer();
    const s = c.sessions.start(strip(c).id);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.savePhoto(s.sessionId, 1, jpeg(100));
    const f = c.repos.sessions.files(s.sessionId);
    expect(f).toHaveLength(1);
    expect(Number(f[0]!.bytes)).toBe(164);
    const dir = join(c.sessions['sessionsDir'], f[0]!.storage_path, '..');
    expect(readdirSync(dir)).toHaveLength(1);
  });
});

/** A booth with its database on disk, as in the app. */
function diskBooth(dataDir = mkdtempSync(join(tmpdir(), 'sqc-booth-'))) {
  const open = () => {
    const restored = applyPendingRestore(dataDir);
    const c = createContainer({ databaseFile: join(dataDir, DB_FILE), dataDir, isKioskOpen: () => false, connectivity: () => ({ online: false, checkedAt: '', method: 'test' }) });
    const tm = c.settings.get('touristMode');
    c.settings.update('touristMode', { ...tm, sessionConfig: { ...tm.sessionConfig, shotsToTake: 1 } }, actor);
    return { c, restored };
  };
  return { dataDir, open };
}
const usb = () => mkdtempSync(join(tmpdir(), 'sqc-usb-'));

describe('backup and restore', () => {
  it('writes changes safely to disk', () => {
    const { c } = diskBooth().open();
    expect(Number(c.db.get<{ synchronous: number }>('PRAGMA synchronous')!.synchronous)).toBe(2);
    c.db.close();
  });

  it('restores events, designs and sales on another Mac, without guest photos by default', async () => {
    const { c } = diskBooth().open();
    setupOwner(c);
    const id = finished(c, strip(c).id);
    c.events.create(eventInput(c), actor);
    writeFileSync(join(c.backup['dataDir'], 'assets', 'art.png'), 'art');
    const drive = usb();
    c.backup.chooseFolder(drive, actor);
    const st = await c.backup.run(actor);
    expect(st.lastError).toBeNull();
    expect(st.lastBackupAt).not.toBeNull();
    c.db.close();

    const mac = diskBooth();
    const fresh = mac.open().c;
    const p = await fresh.backup.inspect(drive);
    expect(p).toMatchObject({ sameBooth: false, events: 1, completedSessions: 1, hasPhotos: false });
    await fresh.backup.prepareRestore(p.token, actor);
    fresh.db.close();

    const { c: back, restored } = mac.open();
    expect(restored).toBe(true);
    expect(back.boothId).toBe(c.boothId);
    expect(back.auth.state().setupComplete).toBe(true);
    expect(back.sessions.get(id)).toMatchObject({ status: 'completed', finalUrl: null });
    expect(readFileSync(join(mac.dataDir, 'assets', 'art.png'), 'utf8')).toBe('art');
    expect(readdirSync(mac.dataDir).some((f) => f.startsWith('before-restore-'))).toBe(true);
    back.db.close();
    // Starting again does not restore twice.
    const again = mac.open();
    expect(again.restored).toBe(false);
    again.c.db.close();
  });

  it('keeps the photos on this Mac when an older backup without photos is restored', async () => {
    const booth = diskBooth();
    const { c } = booth.open();
    const id = finished(c, strip(c).id);
    const drive = usb();
    c.backup.chooseFolder(drive, actor);
    await c.backup.run(actor);
    const p = await c.backup.inspect(drive);
    expect(p.sameBooth).toBe(true);
    await c.backup.prepareRestore(p.token, actor);
    c.db.close();
    const { c: back } = booth.open();
    expect(existsSync(back.sessions.finalFile(id).path)).toBe(true);
    back.db.close();
  });

  it('includes photos when asked, and removes photos deleted on the booth', async () => {
    const { c } = diskBooth().open();
    const t = strip(c);
    const a = finished(c, t.id), b = finished(c, t.id);
    const drive = usb();
    c.backup.chooseFolder(drive, actor);
    c.backup.setOptions({ automatic: false, includePhotos: true }, actor);
    await c.backup.run(actor);
    const month = join(drive, 'SiquiCrafts Booth Backup', c.boothId, 'sessions', c.sessions.get(a).startedAt.slice(0, 7));
    expect(readdirSync(month).sort()).toEqual([a, b].sort());
    c.sessions.deletePhotos(a, actor);
    await c.backup.run(actor);
    expect(readdirSync(month)).toEqual([b]);
    c.backup.setOptions({ automatic: false, includePhotos: false }, actor);
    await c.backup.run(actor);
    expect(existsSync(month)).toBe(false);
    c.db.close();
  });

  it('refuses a missing drive, a damaged backup and a folder without one', async () => {
    const { c } = diskBooth().open();
    const drive = usb();
    c.backup.chooseFolder(drive, actor);
    await c.backup.run(actor);
    const dir = join(drive, 'SiquiCrafts Booth Backup', c.boothId, 'database');
    writeFileSync(join(dir, readdirSync(dir)[0]!), 'broken');
    await expect(c.backup.inspect(drive)).rejects.toThrow(/damaged/);
    await expect(c.backup.inspect(usb())).rejects.toThrow(/No booth backup/);
    expect(() => c.backup.chooseFolder(join(c.backup['dataDir'], 'assets'), actor)).toThrow(/outside/);
    rmSync(drive, { recursive: true });
    await expect(c.backup.run(actor)).rejects.toThrow(/not connected/);
    expect(existsSync(drive)).toBe(false); // never recreated on the internal disk
    expect(c.backup.status().reachable).toBe(false);
    c.db.close();
  });

  it('runs once a day by itself and keeps the last seven copies', async () => {
    const { c } = diskBooth().open();
    const drive = usb();
    c.backup.chooseFolder(drive, actor);
    const dbs = () => readdirSync(join(drive, 'SiquiCrafts Booth Backup', c.boothId, 'database')).length;
    await c.backup.runIfDue();
    await c.backup.runIfDue();
    expect(dbs()).toBe(1);
    await c.backup.runIfDue(Date.now() + 21 * 60 * MIN);
    expect(dbs()).toBe(2);
    for (let i = 0; i < 7; i++) await c.backup.run(actor);
    expect(dbs()).toBe(7);
    c.db.close();
  });

  it('ignores a restore that was cut short while copying', () => {
    const booth = diskBooth();
    booth.open().c.db.close();
    mkdirSync(join(booth.dataDir, 'restore-staging'));
    writeFileSync(join(booth.dataDir, 'restore-staging', DB_FILE), 'half');
    const { c, restored } = booth.open();
    expect(restored).toBe(false);
    expect(existsSync(join(booth.dataDir, 'restore-staging'))).toBe(false);
    c.db.close();
  });
});

describe('ready check', () => {
  const screens = [{ id: 1, label: 'Built-in display', width: 1440, height: 900, scaleFactor: 2, internal: true, primary: true, touch: 'unknown' as const }];
  const find = (r: Awaited<ReturnType<C['ready']['check']>>, id: string) => r.items.find((i) => i.id === id);

  it('reports what is missing instead of assuming it works', async () => {
    const c = testContainer();
    const r = await c.ready.check({ displays: screens, onBattery: true });
    expect(find(r, 'designs')!.state).toBe('problem');
    expect(find(r, 'printer')).toMatchObject({ state: 'problem', detail: 'No printer added yet' });
    expect(find(r, 'screen')!.state).toBe('attention');
    expect(find(r, 'power')!.state).toBe('attention');
    expect(find(r, 'backup')!.state).toBe('attention');
    expect(r.paper).toEqual([]);
  });

  it('says when designs are left out because no product prints their size', async () => {
    const c = testContainer();
    const t = strip(c);
    const listed = () => c.templates.list({ collectionId: 'all', status: 'enabled', search: '' })[0]!;
    const why = () => hiddenReason(listed(), c.products.list());
    const designs = async () => find(await c.ready.check({ displays: screens, onBattery: false }), 'designs')!;
    expect(why()).toBeNull(); // no products at all: every design is offered
    expect((await designs()).state).toBe('ok');

    const photo = c.templates.listFormats().find((f) => f.enabled && f.id !== t.formatId)!;
    const sell = (formatId: string) => {
      const p = c.products.save(null, { name: `DEMO ${formatId}`, description: '', kind: 'photo', formatId, priceCentavos: 10000, copies: 1 }, actor);
      c.products.setStatus(p.id, 'active', actor);
    };
    sell(photo.id);
    expect(why()).toMatchObject({ text: expect.stringMatching(/^no product on sale for/), link: '/products' });
    expect(await designs()).toMatchObject({ state: 'problem', detail: expect.stringMatching(/Guests see 0 of 1 designs/) });
    sell(t.formatId);
    expect(why()).toBeNull();
    expect((await designs()).state).toBe('ok');
    expect(hiddenReason({ ...listed(), visibility: 'private' }, [])!.text).toMatch(/private/);
    expect(hiddenReason({ ...listed(), visibility: 'private', eventCount: 1 }, [])).toBeNull();
    expect(hiddenReason({ ...listed(), status: 'draft', formatEnabled: false }, [])).toBeNull();
  });

  it('checks the printer for the designs on sale, and counts paper from what staff entered', async () => {
    const c = testContainer();
    const t = strip(c);
    let list = [{ name: 'SELPHY', displayName: 'Canon SELPHY CP1500', description: '', isDefault: true, status: '' }];
    c.printing.attach({ list: async () => list, print: async () => {} }, () => {});
    const [p] = await c.printing.addPrinter('SELPHY', actor);
    const check = async () => find(await c.ready.check({ displays: screens, onBattery: false }), 'printer')!;
    expect((await check()).detail).toMatch(/No printer is chosen/);
    c.printing.setRoutes('tourist', [{ formatId: t.formatId, printerId: p!.id }], actor);
    expect(await check()).toMatchObject({ state: 'attention' });
    await c.printing.confirmProfile(p!.profiles.find((x) => x.formatId === t.formatId)!.id, true, actor);
    expect((await check()).state).toBe('ok');

    expect(c.ready.setPaper(p!.id, 18, actor)[0]).toMatchObject({ loaded: 18, sentSince: 0 });
    await new Promise((r) => setTimeout(r, 5));
    c.printing.printSession(finished(c, t.id), 'session', actor, 4);
    await new Promise((r) => setTimeout(r, 20));
    const after = await c.ready.check({ displays: screens, onBattery: false });
    expect(after.paper[0]).toMatchObject({ loaded: 18, sentSince: 2 }); // 4 strips, two per sheet

    list = [];
    expect(await check()).toMatchObject({ state: 'problem', detail: expect.stringMatching(/cannot find/) });
  });
});
