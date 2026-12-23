import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import { chooseAdminDisplay, chooseKioskDisplay } from '../../src/main/services/deviceService';
import type { DisplayInfo } from '../../src/shared/schemas/session';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Minimal JPEG header with a SOF0 marker (enough for signature and size checks). */
function jpeg(w = 640, h = 480): string {
  const b = Buffer.alloc(64);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]);
  b.writeUInt16BE(h, 7);
  b.writeUInt16BE(w, 9);
  return b.toString('base64');
}
function png(w: number, h: number): string {
  const b = Buffer.alloc(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
}

function enabledStrip(c: ReturnType<typeof testContainer>, perms = DEFAULT_PERMISSIONS, slots = [1, 2, 3]) {
  const f = c.templates.listFormats().find((x) => x.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1',
    orientation: 'portrait',
    widthPx: f.widthPx,
    heightPx: f.heightPx,
    dpi: f.dpi,
    bleedPx: f.bleedPx,
    safePx: f.safePx,
    background: '#FFF9F0',
    layers: slots.map((n, i) => ({
      id: `p${n}`,
      name: `Photo ${n}`,
      type: 'photo' as const,
      x: 40,
      y: 40 + i * 460,
      w: 520,
      h: 420,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      captureIndex: n,
      mask: 'rect' as const,
      cornerRadius: 0,
      fit: 'cover' as const,
      placeholderColor: '#E3F6F3'
    }))
  };
  const t = c.templates.save(
    null,
    {
      meta: { name: `DEMO Strip ${Math.random().toString(36).slice(2, 7)}`, description: '', collectionId: null, visibility: 'public' },
      formatId: f.id,
      layout,
      permissions: perms,
      note: '',
      previewPng: `data:image/png;base64,${PNG_1x1}`
    },
    actor
  );
  c.templates.setStatus(t.id, 'enabled', actor);
  return t;
}

const custom = { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' as const };

describe('photo sessions', () => {
  it('runs a full session: start, photos, retake, complete', () => {
    const c = testContainer();
    const t = enabledStrip(c);
    const s = c.sessions.start(t.id);
    expect(s.shortCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(s.template.captureOrder).toEqual([1, 2, 3]);
    // The template decides how many photos are taken.
    expect(s.config.photosPerSession).toBe(3);

    expect(() => c.sessions.complete(s.sessionId, custom, png(600, 1800))).toThrow(/missing/);
    for (const i of [1, 2, 3]) c.sessions.savePhoto(s.sessionId, i, jpeg());
    expect(c.sessions.savePhoto(s.sessionId, 2, jpeg()).retakesUsed).toBe(1);
    // Default config allows one retake.
    expect(() => c.sessions.savePhoto(s.sessionId, 1, jpeg())).toThrow(/No retakes left/);
    expect(() => c.sessions.savePhoto(s.sessionId, 4, jpeg())).toThrow(/no photo with that number/);
    expect(() => c.sessions.savePhoto(s.sessionId, 1, png(10, 10))).toThrow(/JPEG/);

    expect(() => c.sessions.complete(s.sessionId, custom, png(100, 100))).toThrow(/600×1800/);
    expect(c.sessions.complete(s.sessionId, custom, png(600, 1800)).shortCode).toBe(s.shortCode);

    const d = c.sessions.get(s.sessionId);
    expect(d.status).toBe('completed');
    expect(d.templateVersion).toBe(1);
    expect(d.originals.map((o) => o.captureIndex)).toEqual([1, 2, 3]);
    expect(d.retakesUsed).toBe(1);
    expect(d.finalUrl).toMatch(/^sqc-asset:\/\/session\//);
    expect(existsSync(c.sessions.finalFile(s.sessionId).path)).toBe(true);
    expect(() => c.sessions.savePhoto(s.sessionId, 1, jpeg())).toThrow(/already ended/);
    expect(c.overview.get().today.completedSessions).toBe(1);
  });

  it('takes extra photos so the guest can pick and arrange the best ones', () => {
    const c = testContainer({ shotsToTake: 6 });
    const t = enabledStrip(c);
    const s = c.sessions.start(t.id);
    expect(s.template.captureOrder).toEqual([1, 2, 3]);
    expect(s.config.shotsToTake).toBe(6);
    for (const i of [1, 2, 3, 4, 5]) c.sessions.savePhoto(s.sessionId, i, jpeg());
    expect(() => c.sessions.savePhoto(s.sessionId, 7, jpeg())).toThrow(/no photo with that number/);
    expect(() => c.sessions.complete(s.sessionId, custom, png(600, 1800))).toThrow(/missing/);
    c.sessions.savePhoto(s.sessionId, 6, jpeg());
    // Each spot needs its own photo from this session.
    expect(() => c.sessions.complete(s.sessionId, { ...custom, arrangement: [6, 6, 1] }, png(600, 1800))).toThrow(/different photo/);
    expect(() => c.sessions.complete(s.sessionId, { ...custom, arrangement: [6, 2] }, png(600, 1800))).toThrow(/different photo/);
    c.sessions.complete(s.sessionId, { ...custom, arrangement: [6, 2, 4] }, png(600, 1800));
    const d = c.sessions.get(s.sessionId);
    expect(d.customization?.arrangement).toEqual([6, 2, 4]);
    expect(d.originals.map((o) => o.captureIndex)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(d.photoCount).toBe(6);
  });

  it('never takes fewer photos than the design has spots', () => {
    const c = testContainer({ shotsToTake: 2 });
    const s = c.sessions.start(enabledStrip(c).id);
    expect(s.config.shotsToTake).toBe(3);
  });

  it('only starts sessions for templates customers can see', () => {
    const c = testContainer();
    const t = enabledStrip(c);
    c.templates.setStatus(t.id, 'disabled', actor);
    expect(() => c.sessions.start(t.id)).toThrow(/not available/);
  });

  it('uses event templates in Event Mode', () => {
    const c = testContainer();
    setupOwner(c);
    const pub = enabledStrip(c);
    const forEvent = enabledStrip(c);
    const ev = c.events.create(eventInput(c), actor);
    c.events.setStatus(ev.id, 'active', actor);
    c.templates.setEventTemplates(ev.id, [forEvent.id], actor);
    c.mode.set({ mode: 'event', eventId: ev.id }, actor);
    expect(() => c.sessions.start(pub.id)).toThrow(/not available/);
    const s = c.sessions.start(forEvent.id);
    expect(c.sessions.get(s.sessionId).eventId).toBe(ev.id);
  });

  it('enforces customer permissions', () => {
    const c = testContainer();
    const t = enabledStrip(c, { ...DEFAULT_PERMISSIONS, personalMessage: 'editable', personalMessageMaxLength: 10, colors: 'presets', colorPresets: ['#03AE9E'] });
    const s = c.sessions.start(t.id);
    for (const i of [1, 2, 3]) c.sessions.savePhoto(s.sessionId, i, jpeg());
    expect(() => c.sessions.complete(s.sessionId, { ...custom, customerName: 'Ana' }, png(600, 1800))).toThrow(/does not take a name/);
    expect(() => c.sessions.complete(s.sessionId, { ...custom, personalMessage: 'way too long message' }, png(600, 1800))).toThrow(/too long/);
    expect(() => c.sessions.complete(s.sessionId, { ...custom, color: '#000000' }, png(600, 1800))).toThrow(/color/);
    // Filters are booth-wide (Settings → Kiosk), not per template.
    expect(s.template.permissions.filters).toEqual(['original', 'bw', 'warm-vintage', 'tropical-warm', 'soft-film']);
    c.settings.update('kiosk', { ...c.settings.get('kiosk'), photoFilters: ['original', 'bw'], defaultPhotoFilter: 'bw' }, { userId: null });
    expect(() => c.sessions.complete(s.sessionId, { ...custom, filter: 'soft-film' }, png(600, 1800))).toThrow(/filter/);
    c.sessions.complete(s.sessionId, { ...custom, personalMessage: ' Hi\n there ', color: '#03ae9e', filter: 'bw' }, png(600, 1800));
    expect(c.sessions.get(s.sessionId).customization).toMatchObject({ personalMessage: 'Hi there', color: '#03ae9e', filter: 'bw', showDate: true });
  });

  it('checks island stickers and the passport stamp', () => {
    const c = testContainer();
    const t = enabledStrip(c);
    const s = c.sessions.start(t.id);
    for (const i of [1, 2, 3]) c.sessions.savePhoto(s.sessionId, i, jpeg());
    const st = (id: string) => ({ id, x: 300, y: 900, size: 180, rotation: 0 });
    const stamp = st('passport-stamp');
    expect(() => c.sessions.complete(s.sessionId, { ...custom, stickers: [stamp, stamp] }, png(600, 1800))).toThrow(/one passport stamp/);
    expect(() => c.sessions.complete(s.sessionId, { ...custom, stickers: Array.from({ length: 13 }, () => st('turtle')) }, png(600, 1800))).toThrow();
    expect(() => c.sessions.complete(s.sessionId, { ...custom, stickers: [st('not-a-sticker')] }, png(600, 1800))).toThrow();
    const kiosk = c.settings.get('kiosk');
    c.settings.update('kiosk', { ...kiosk, stickersEnabled: false, passportStamp: false }, { userId: null });
    expect(() => c.sessions.complete(s.sessionId, { ...custom, stickers: [st('hibiscus')] }, png(600, 1800))).toThrow(/sticker/i);
    expect(() => c.sessions.complete(s.sessionId, { ...custom, stickers: [stamp] }, png(600, 1800))).toThrow(/stamp/);
    c.settings.update('kiosk', kiosk, { userId: null });
    c.sessions.complete(s.sessionId, { ...custom, stickers: [st('hibiscus'), stamp] }, png(600, 1800));
    expect(c.sessions.get(s.sessionId).customization?.stickers).toHaveLength(2);
  });

  it('deletes photos of abandoned sessions and keeps the record', () => {
    const c = testContainer();
    const t = enabledStrip(c);
    const s = c.sessions.start(t.id);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.abandon(s.sessionId);
    const d = c.sessions.get(s.sessionId);
    expect(d.status).toBe('abandoned');
    expect(d.originals).toEqual([]);
    expect(d.photosDeletedAt).not.toBeNull();
    expect(c.repos.sessions.files(s.sessionId)).toEqual([]);
  });

  it('applies local retention and cleans sessions left open', () => {
    const c = testContainer();
    const t = enabledStrip(c, DEFAULT_PERMISSIONS, [1]);
    const done = c.sessions.start(t.id);
    c.sessions.savePhoto(done.sessionId, 1, jpeg());
    c.sessions.complete(done.sessionId, custom, png(600, 1800));
    const path = c.sessions.finalFile(done.sessionId).path;
    const open = c.sessions.start(t.id);

    expect(c.sessions.purge(new Date())).toEqual({ expired: 0, stale: 0 });
    const later = new Date(Date.now() + 91 * 86_400_000);
    expect(c.sessions.purge(later)).toEqual({ expired: 1, stale: 1 });
    expect(existsSync(path)).toBe(false);
    expect(c.sessions.get(done.sessionId).finalUrl).toBeNull();
    expect(c.sessions.get(open.sessionId).status).toBe('abandoned');
    expect(c.sessions.list({ status: 'completed', eventId: 'all', search: '', withPhotos: true, limit: 50, offset: 0 }).total).toBe(0);

    // 0 = keep until deleted manually
    c.settings.update('retention', { localRetentionDays: 0, cloudRetentionDays: 30 }, actor);
    const kept = c.sessions.start(t.id);
    c.sessions.savePhoto(kept.sessionId, 1, jpeg());
    c.sessions.complete(kept.sessionId, custom, png(600, 1800));
    expect(c.sessions.purge(new Date(Date.now() + 5000 * 86_400_000)).expired).toBe(0);
    c.sessions.deletePhotos(kept.sessionId, actor);
    expect(c.sessions.get(kept.sessionId).finalUrl).toBeNull();
  });

  it('searches and filters the session list', () => {
    const c = testContainer();
    const t = enabledStrip(c, DEFAULT_PERMISSIONS, [1]);
    const a = c.sessions.start(t.id);
    c.sessions.savePhoto(a.sessionId, 1, jpeg());
    c.sessions.complete(a.sessionId, custom, png(600, 1800));
    c.sessions.start(t.id);
    const base = { eventId: 'all' as const, search: '', withPhotos: false, limit: 50, offset: 0 };
    expect(c.sessions.list({ ...base, status: 'completed' }).total).toBe(1);
    expect(c.sessions.list({ ...base, status: 'all' }).total).toBe(2);
    expect(c.sessions.list({ ...base, status: 'all', search: a.shortCode.toLowerCase() }).items[0]!.id).toBe(a.sessionId);
    expect(c.sessions.list({ ...base, status: 'all', eventId: 'tourist' }).total).toBe(2);
  });
});

describe('devices', () => {
  const d = (o: Partial<DisplayInfo>): DisplayInfo => ({ id: 1, label: '', width: 1470, height: 956, scaleFactor: 2, internal: true, primary: true, touch: 'unknown', ...o });
  it('opens the kiosk on the external screen automatically', () => {
    const laptop = d({ id: 1, label: 'Built-in Retina Display' });
    const touch = d({ id: 2, label: 'Touch monitor', internal: false, primary: false, width: 1920, height: 1080 });
    expect(chooseKioskDisplay([laptop], 'auto').displayId).toBe(1);
    expect(chooseKioskDisplay([laptop, touch], 'auto').displayId).toBe(2);
    expect(chooseKioskDisplay([laptop, touch], 'primary').displayId).toBe(1);
    expect(chooseKioskDisplay([laptop, touch], 2).displayId).toBe(2);
    expect(chooseKioskDisplay([laptop], 2)).toMatchObject({ displayId: 1, reason: expect.stringMatching(/not connected/) });
    // The admin stays open on the other screen, and hides when there is none or the touchscreen was unplugged.
    expect(chooseAdminDisplay([laptop, touch], 2, 'auto')).toBe(1);
    expect(chooseAdminDisplay([laptop, touch], 1, 'primary')).toBe(2);
    expect(chooseAdminDisplay([laptop], 1, 'auto')).toBeNull();
    expect(chooseAdminDisplay([laptop, touch], 1, 'auto')).toBeNull();
  });

  it('reports the camera only from real tests', () => {
    const c = testContainer();
    expect(c.devices.cameraStatus().state).toBe('not_configured');
    c.devices.reportCamera({ ok: true, label: 'FaceTime HD Camera', width: 1920, height: 1080, error: '' }, 'admin');
    expect(c.overview.get().camera).toMatchObject({ state: 'connected', detail: expect.stringMatching(/1920×1080/) });
    c.devices.reportCamera({ ok: false, label: 'FaceTime HD Camera', width: 0, height: 0, error: 'Camera access was denied' }, 'kiosk');
    expect(c.devices.cameraStatus()).toMatchObject({ state: 'disconnected', detail: 'Camera access was denied' });
  });
});
