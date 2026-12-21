import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import { startFakeCloud, type FakeCloud } from '../e2e/fakeCloud.mjs';
import { setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const jpeg = () => {
  const b = Buffer.alloc(128);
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
  c.settings.update('cloud', { projectUrl: cloud.url, publishableKey: 'sb_publishable_test', downloadPageUrl: 'https://siquicraft.example/photos' }, actor);
  const strip = c.templates.listFormats().find((f) => f.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1', orientation: 'portrait', widthPx: strip.widthPx, heightPx: strip.heightPx, dpi: strip.dpi, bleedPx: 0, safePx: strip.safePx, background: '#FFF9F0',
    layers: [{ id: 'p1', name: 'Photo 1', type: 'photo', x: 40, y: 40, w: 520, h: 420, rotation: 0, opacity: 1, visible: true, locked: false, captureIndex: 1, mask: 'rect', cornerRadius: 0, fit: 'cover', placeholderColor: '#E3F6F3' }]
  };
  const tpl = c.templates.save(
    null,
    { meta: { name: 'Strip', description: '', collectionId: null, visibility: 'public' }, formatId: strip.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` },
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
  return { c, cloud: cloud!, session, connect, tplId: tpl.id };
}

describe('Booth sales for SiquiCrafts Studio', () => {
  it('waits while not connected, then sends a record for each finished session', async () => {
    const { c, cloud, session, connect } = await setup();
    const id = session();
    expect(c.sessions.get(id).saleSync).toBe('waiting');
    await c.sales.kick();
    expect(cloud.state.sales.size).toBe(0);
    await connect();
    await c.sales.kick();
    expect(cloud.state.sales.size).toBe(1);
    const sale = [...cloud.state.sales.values()][0]!;
    expect(sale).toMatchObject({ sessionId: id, mode: 'tourist', paidAt: null, paymentMethod: null });
    expect(c.sessions.get(id).saleSync).toBe('sent');
    // Only sales data: no photos, names or messages.
    expect(Object.keys(sale).sort()).toEqual(
      ['boothId', 'completedAt', 'copies', 'eventName', 'locationName', 'mode', 'passTokenHash', 'paidAt', 'paymentMethod', 'priceCentavos', 'productName', 'sessionId', 'shortCode', 'startedAt', 'userId'].sort()
    );
  });

  it('marks paid (cash, GCash) and not paid, and sends each change', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    const id = session();
    await c.sales.kick();
    c.sessions.markPaid(id, 'gcash', actor);
    expect(c.sessions.get(id)).toMatchObject({ paymentMethod: 'gcash', saleSync: 'waiting' });
    await c.sales.kick();
    expect([...cloud.state.sales.values()][0]).toMatchObject({ paymentMethod: 'gcash' });
    expect([...cloud.state.sales.values()][0]!.paidAt).toBeTruthy();
    c.sessions.markPaid(id, null, actor);
    await c.sales.kick();
    expect([...cloud.state.sales.values()][0]).toMatchObject({ paymentMethod: null, paidAt: null });
    expect(c.sessions.get(id).saleSync).toBe('sent');
  });

  it('keeps sales waiting while offline and sends them later', async () => {
    const { c, cloud, session, connect } = await setup();
    await connect();
    cloud.state.offline = true;
    const id = session();
    c.sessions.markPaid(id, 'cash', actor);
    await c.sales.kick();
    expect(c.sessions.get(id).saleSync).toBe('waiting');
    cloud.state.offline = false;
    c.db.run('UPDATE sessions SET sale_next_attempt_at = NULL');
    await c.sales.kick();
    expect(c.sessions.get(id).saleSync).toBe('sent');
    expect([...cloud.state.sales.values()][0]).toMatchObject({ paymentMethod: 'cash' });
  });

  it('only finished sessions can be marked paid', async () => {
    const { c, tplId } = await setup();
    const s = c.sessions.start(tplId, null);
    expect(() => c.sessions.markPaid(s.sessionId, 'cash', actor)).toThrow('Only finished sessions');
  });
});
