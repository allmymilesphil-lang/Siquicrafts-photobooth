import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import { startFakeCloud, type FakeCloud } from '../e2e/fakeCloud.mjs';
import { setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const jpeg = (n = 64) => {
  const b = Buffer.alloc(Math.max(n, 128));
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80]);
  return b.toString('base64');
};
const png = (w: number, h: number) => {
  const b = Buffer.alloc(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
};
const box = { available: () => true, encrypt: (s: string) => `enc:${Buffer.from(s).toString('hex')}`, decrypt: (s: string) => Buffer.from(s.slice(4), 'hex').toString() };

let cloud: FakeCloud | null = null;
afterEach(async () => {
  await cloud?.close();
  cloud = null;
});

async function setup() {
  cloud = await startFakeCloud();
  const c = testContainer({ secretBox: box, fetch: (url, init) => fetch(url, init) });
  setupOwner(c);
  c.settings.update('cloud', { projectUrl: cloud.url, publishableKey: 'sb_publishable_test', downloadPageUrl: 'https://siquicraft.example/photos.html' }, actor);
  const strip = c.templates.listFormats().find((f) => f.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1', orientation: 'portrait', widthPx: strip.widthPx, heightPx: strip.heightPx, dpi: strip.dpi, bleedPx: 0, safePx: strip.safePx, background: '#FFF9F0',
    layers: [{ id: 'p1', name: 'Photo 1', type: 'photo', x: 40, y: 40, w: 520, h: 420, rotation: 0, opacity: 1, visible: true, locked: false, captureIndex: 1, mask: 'rect', cornerRadius: 0, fit: 'cover', placeholderColor: '#E3F6F3' }]
  };
  const tpl = c.templates.save(
    null,
    { meta: { name: 'DEMO Strip', description: '', collectionId: null, visibility: 'public' }, formatId: strip.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` },
    actor
  );
  c.templates.setStatus(tpl.id, 'enabled', actor);
  const session = () => {
    const s = c.sessions.start(tpl.id, null);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(600, 1800));
    return s.sessionId;
  };
  const connect = () => c.delivery.connect({ boothName: 'Paliton booth', email: cloud!.owner.email, password: cloud!.owner.password }, actor);
  return { c, cloud: cloud!, session, connect };
}

describe('QR delivery', () => {
  it('gives no QR code until the booth is connected and a download page is set', async () => {
    const { c, session } = await setup();
    expect(c.delivery.createForSession(session(), jpeg())).toBeNull();
    expect(c.delivery.status().connected).toBe(false);
  });

  it('connects with an owner sign-in and stores the booth key only encrypted', async () => {
    const { c, cloud, connect } = await setup();
    await expect(c.delivery.connect({ boothName: 'Paliton booth', email: cloud.owner.email, password: 'wrong-password' }, actor)).rejects.toThrow('Email or password is not correct');
    const st = await connect();
    expect(st.connected).toBe(true);
    expect(st.ready).toBe(true);
    const row = c.repos.delivery.link()!;
    expect(row.key_cipher.startsWith('enc:')).toBe(true);
    expect(cloud.state.booths).toHaveLength(1);
    expect(cloud.state.booths[0]!.keyHash).toMatch(/^[0-9a-f]{64}$/);
    // The password is not stored anywhere in the booth database.
    expect(JSON.stringify(c.db.all('SELECT * FROM cloud_link'))).not.toContain(cloud.owner.password);
  });

  it('shows the QR at once, uploads in the background, and sends only the token hash', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    const id = session();
    const d = c.delivery.createForSession(id, jpeg(2000))!;
    expect(d.url).toMatch(/^https:\/\/siquicraft\.example\/photos\.html#t=[A-Za-z0-9_-]{24}$/);
    const token = d.url.split('#t=')[1]!;
    await c.delivery.kick();
    const info = c.delivery.forSession(id)!;
    expect(info.status).toBe('uploaded');
    const up = [...cloud.state.deliveries.values()][0]!;
    expect(up.tokenHash).toBe(sha(token));
    expect(JSON.stringify([...cloud.state.deliveries.values()])).not.toContain(token);
    // Default link life is 7 days.
    const days = (new Date(d.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(7);
    // Same session again returns the same link (no duplicates).
    expect(c.delivery.createForSession(id, jpeg(2000))!.url).toBe(d.url);
  });

  it('sends the moving clip with the photo, and skips a clip that is not a GIF', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200)]).toString('base64');
    const id = session();
    c.delivery.createForSession(id, jpeg(2000), gif);
    const bad = session();
    c.delivery.createForSession(bad, jpeg(2000), jpeg(500));
    await c.delivery.kick();
    const d = cloud.state.deliveries.get(`${cloud.state.booths[0]!.id}/${id}`)!;
    expect(cloud.state.objects.get(`${d.id}.gif`)).toBe(gif);
    const d2 = cloud.state.deliveries.get(`${cloud.state.booths[0]!.id}/${bad}`)!;
    expect(cloud.state.objects.has(`${d2.id}.gif`)).toBe(false);
    expect(c.delivery.forSession(bad)!.status).toBe('uploaded');
  });

  it('keeps waiting while offline and uploads once back online', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    cloud.state.offline = true;
    const id = session();
    c.delivery.createForSession(id, jpeg());
    await c.delivery.kick();
    let info = c.delivery.forSession(id)!;
    expect(info.status).toBe('failed');
    expect(info.lastError).toMatch(/internet/);
    cloud.state.offline = false;
    c.delivery.retry(id, actor);
    await c.delivery.kick();
    info = c.delivery.forSession(id)!;
    expect(info.status).toBe('uploaded');
  });

  it('removes the online copy when photos are deleted on the booth', async () => {
    const { c, cloud, session, connect } = await setup();
    const owner = await connect();
    expect(owner.connected).toBe(true);
    const id = session();
    c.delivery.createForSession(id, jpeg());
    await c.delivery.kick();
    c.sessions.deletePhotos(id, actor);
    await c.delivery.kick();
    expect(c.delivery.forSession(id)!.status).toBe('revoked');
    expect([...cloud.state.deliveries.values()][0]!.deletedAt).not.toBeNull();
    expect(cloud.state.objects.size).toBe(0);
  });

  it('stops at the storage cap with a clear message', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    cloud.state.capBytes = 1000;
    const id = session();
    c.delivery.createForSession(id, jpeg(5000));
    await c.delivery.kick();
    const info = c.delivery.forSession(id)!;
    expect(info.status).toBe('failed');
    expect(info.lastError).toMatch(/storage is full/);
  });

  it('respects delivery turned off', async () => {
    const { c, session, connect } = await setup();
    await connect();
    c.settings.update('delivery', { ...c.settings.get('delivery'), enabled: false }, actor);
    expect(c.delivery.createForSession(session(), jpeg())).toBeNull();
  });

  it('refuses a share copy that is not a JPEG', async () => {
    const { c, session, connect } = await setup();
    await connect();
    expect(() => c.delivery.createForSession(session(), png(10, 10))).toThrow('JPEG');
  });
});
