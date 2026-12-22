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

describe('Paying booth sessions with SiquiCrafts credits', () => {
  const hash = 'a'.repeat(64);
  async function withPass(price = 18000) {
    const t = await setup();
    await t.connect();
    t.cloud.state.passes.push({ tokenHash: hash, code: 'ABCDEF', design: null, expiresAt: new Date(Date.now() + 864e5).toISOString(), usedAt: null, boothId: null, sessionId: null, userId: 'user-1' });
    t.cloud.state.customerNames.set('user-1', 'Rica');
    t.cloud.state.credits.push({ userId: 'user-1', kind: 'topup', amount: 550 });
    const s = t.c.sessions.start(t.tplId, null, hash);
    t.c.sessions.savePhoto(s.sessionId, 1, jpeg());
    t.c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(600, 1800));
    t.c.db.run('UPDATE sessions SET price_centavos = ? WHERE id = ?', [price, s.sessionId]);
    return { ...t, id: s.sessionId };
  }

  it('shows the balance, pays once, syncs as credits and gives credits back', async () => {
    const { c, cloud, id } = await withPass();
    expect(c.sessions.get(id).hasPass).toBe(true);
    expect(await c.credits.balance(id)).toMatchObject({ state: 'ok', name: 'Rica', balance: 550, price: 180 });
    await c.credits.pay(id, actor);
    await c.credits.pay(id, actor); // repeat is harmless
    expect(c.sessions.get(id)).toMatchObject({ paymentMethod: 'credits' });
    expect(cloud.state.credits.filter((x) => x.kind === 'spend')).toHaveLength(1);
    expect((await c.credits.balance(id)).balance).toBe(370);
    await c.sales.kick();
    expect([...cloud.state.sales.values()][0]).toMatchObject({ paymentMethod: 'credits', userId: 'user-1' });
    // Changing to cash gives the credits back first.
    await c.credits.markPaid(id, 'cash', actor);
    expect(c.sessions.get(id)).toMatchObject({ paymentMethod: 'cash' });
    expect((await c.credits.balance(id)).balance).toBe(550);
    await c.sales.kick();
    expect([...cloud.state.sales.values()][0]).toMatchObject({ paymentMethod: 'cash' });
  });

  it('refuses when there are not enough credits, or no pass', async () => {
    const { c, id, tplId } = await withPass(60000);
    await expect(c.credits.pay(id, actor)).rejects.toThrow('Not enough credits');
    expect(c.sessions.get(id).paidAt).toBeNull();
    const s = c.sessions.start(tplId, null);
    expect(c.sessions.get(s.sessionId).hasPass).toBe(false);
    expect(await c.credits.balance(s.sessionId)).toMatchObject({ state: 'no_pass' });
  });

  it('a pass made without signing in has no account', async () => {
    const { c, cloud, id } = await withPass();
    cloud.state.passes[0]!.userId = null;
    expect(await c.credits.balance(id)).toMatchObject({ state: 'no_account' });
  });

  it('pays with the personal pay QR from the app, once, without a Session Pass', async () => {
    const { c, cloud, tplId } = await withPass();
    const { createHash } = await import('node:crypto');
    const code = 'K7Q2MX9P';
    cloud.state.payCodes.push({ codeHash: createHash('sha256').update(code).digest('hex'), userId: 'user-1', expiresAt: new Date(Date.now() + 300e3).toISOString(), usedRef: null });
    const s = c.sessions.start(tplId, null);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(600, 1800));
    c.db.run('UPDATE sessions SET price_centavos = ? WHERE id = ?', [18000, s.sessionId]);
    expect(c.sessions.get(s.sessionId).hasPass).toBe(false);
    // The QR text and the typed letters both work.
    expect(await c.credits.balance(s.sessionId, 'SQCPAY-' + code)).toMatchObject({ state: 'ok', name: 'Rica', balance: 550, price: 180 });
    await c.credits.pay(s.sessionId, actor, 'k7q2 mx9p');
    expect(c.sessions.get(s.sessionId)).toMatchObject({ paymentMethod: 'credits' });
    expect(cloud.state.credits.filter((x) => x.kind === 'spend')).toHaveLength(1);
    // The same code can't pay another session.
    const s2 = c.sessions.start(tplId, null);
    c.sessions.savePhoto(s2.sessionId, 1, jpeg());
    c.sessions.complete(s2.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(600, 1800));
    c.db.run('UPDATE sessions SET price_centavos = ? WHERE id = ?', [18000, s2.sessionId]);
    expect(await c.credits.balance(s2.sessionId, code)).toMatchObject({ state: 'no_account' });
    await expect(c.credits.pay(s2.sessionId, actor, code)).rejects.toThrow('already used');
    await expect(c.credits.balance(s2.sessionId, 'HELLO')).rejects.toThrow('not a SiquiCrafts pay code');
  });

  it('an expired pay code is refused', async () => {
    const { c, cloud, id } = await withPass();
    const { createHash } = await import('node:crypto');
    cloud.state.payCodes.push({ codeHash: createHash('sha256').update('ABCDEFGH').digest('hex'), userId: 'user-1', expiresAt: new Date(Date.now() - 1000).toISOString(), usedRef: null });
    expect(await c.credits.balance(id, 'ABCDEFGH')).toMatchObject({ state: 'no_account', message: expect.stringContaining('expired') });
  });

  it('a session the guest paid in the app shows as Paid · Credits at the booth by itself', async () => {
    const { c, cloud, id } = await withPass();
    const boothId = cloud.state.booths[0]!.id;
    // The guest taps Pay with credits in the app: the cloud takes 180 credits for this session.
    cloud.state.credits.push({ userId: 'user-1', kind: 'spend', amount: -180, ref: `${boothId}:${id}` } as never);
    await c.sales.kick();
    expect(c.sessions.get(id)).toMatchObject({ paymentMethod: 'credits' });
    expect(c.sessions.get(id).paidAt).toBeTruthy();
    // Giving the credits back at the booth works as before.
    await c.credits.markPaid(id, null, actor);
    expect(c.sessions.get(id).paidAt).toBeNull();
    expect(cloud.state.credits.filter((x) => x.kind === 'refund')).toHaveLength(1);
  });
});
