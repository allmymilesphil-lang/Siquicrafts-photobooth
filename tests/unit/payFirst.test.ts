import { createHash } from 'node:crypto';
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
const CHOICES = { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' };

let cloud: FakeCloud | null = null;
afterEach(async () => {
  await cloud?.close();
  cloud = null;
});

async function setup(balance = 550) {
  cloud = await startFakeCloud();
  const state = cloud.state;
  const c = testContainer({ payFirst: true, secretBox: box, fetch: (url, init) => fetch(url, init) });
  setupOwner(c);
  c.settings.update('cloud', { projectUrl: cloud.url, publishableKey: 'sb_publishable_test', downloadPageUrl: 'https://siquicraft.example/photos' }, actor);
  await c.delivery.connect({ boothName: 'Paliton booth', email: cloud.owner.email, password: cloud.owner.password }, actor);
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
  const product = c.products.save(null, { name: 'Strips', description: '', kind: 'strip', formatId: strip.id, priceCentavos: 18000, copies: 2 }, actor);
  c.products.setStatus(product.id, 'active', actor);
  state.customerNames.set('user-1', 'Rica');
  state.credits.push({ userId: 'user-1', kind: 'topup', amount: balance });
  const code = (text: string, expiresIn = 300e3) => {
    state.payCodes.push({ codeHash: createHash('sha256').update(text).digest('hex'), userId: 'user-1', expiresAt: new Date(Date.now() + expiresIn).toISOString(), usedRef: null });
    return `SQCPAY-${text}`;
  };
  const start = () => c.sessions.start(tpl.id, product.id);
  const finish = (id: string, quantity = 1) => {
    c.sessions.savePhoto(id, 1, jpeg());
    c.sessions.complete(id, CHOICES, png(600, 1800), quantity);
  };
  const credits = () => state.credits.reduce((sum: number, x: { kind: string; amount: number }) => sum + (x.kind === 'spend' ? -Math.abs(x.amount) : x.amount), 0);
  return { c, state, tpl, formatId: strip.id, start, finish, code, credits };
}

describe('pay before the photos', () => {
  it('takes no photo until the session is paid', async () => {
    const { c, start, finish } = await setup();
    const s = start();
    expect(s).toMatchObject({ payFirst: true, paid: false, quantity: 1 });
    expect(() => finish(s.sessionId)).toThrow('not paid yet');
    c.credits.staffPaid(s.sessionId, 1, 'gcash');
    finish(s.sessionId);
    expect(c.sessions.get(s.sessionId)).toMatchObject({ status: 'completed', paymentMethod: 'gcash', priceCentavos: 18000 });
  });

  it('asks nothing when there is no price or the setting is off', async () => {
    const { c, tpl, formatId, start, finish } = await setup();
    const free = c.products.save(null, { name: 'Free strips', description: '', kind: 'strip', formatId, priceCentavos: 0, copies: 2 }, actor);
    c.products.setStatus(free.id, 'active', actor);
    expect(c.sessions.start(tpl.id, free.id).payFirst).toBe(false);
    c.settings.update('kiosk', { ...c.settings.get('kiosk'), payFirst: false }, actor);
    const s = start();
    expect(s.payFirst).toBe(false);
    finish(s.sessionId);
    expect(c.sessions.get(s.sessionId).status).toBe('completed');
  });

  it('charges credits once for the sets chosen, and the sets stay fixed', async () => {
    const { c, state, start, finish, code, credits } = await setup();
    const s = start();
    const qr = code('K7Q2MX9P');
    await c.credits.payAtBooth(s.sessionId, 2, qr);
    await c.credits.payAtBooth(s.sessionId, 2, qr);
    expect(state.credits.filter((x: { kind: string }) => x.kind === 'spend')).toHaveLength(1);
    expect(credits()).toBe(190);
    finish(s.sessionId, 1);
    expect(c.sessions.get(s.sessionId)).toMatchObject({ paymentMethod: 'credits', priceCentavos: 36000 });
    expect(c.db.get<{ quantity: number }>('SELECT quantity FROM sessions WHERE id = ?', [s.sessionId])?.quantity).toBe(2);
    await c.sales.kick();
    expect(credits()).toBe(190);
  });

  it('says why credits did not work, and staff can still take the payment', async () => {
    const { c, state, start, code, credits } = await setup(100);
    const s = start();
    await expect(c.credits.payAtBooth(s.sessionId, 1, 'SQC-ABCDEF')).rejects.toThrow('not a pay QR');
    await expect(c.credits.payAtBooth(s.sessionId, 1, 'SQCPAY-ZZZZ2222')).rejects.toThrow('not known');
    await expect(c.credits.payAtBooth(s.sessionId, 1, code('AAAA2222', -1000))).rejects.toThrow('expired');
    await expect(c.credits.payAtBooth(s.sessionId, 1, code('BBBB2222'))).rejects.toThrow('Not enough credits');
    // After a clear "no" the number of sets can still change.
    c.credits.staffPaid(s.sessionId, 3, 'cash');
    await c.sales.kick();
    expect(c.sessions.get(s.sessionId)).toMatchObject({ paymentMethod: 'cash', priceCentavos: 54000 });
    expect(state.credits).toHaveLength(1);
    expect(credits()).toBe(100);
  });

  it('gives credits back when the guest leaves before the print', async () => {
    const { c, start, code, credits } = await setup();
    const s = start();
    await c.credits.payAtBooth(s.sessionId, 1, code('CCCC2222'));
    expect(credits()).toBe(370);
    c.sessions.abandon(s.sessionId);
    await c.sales.kick();
    await c.sales.kick();
    expect(credits()).toBe(550);
    expect(c.sessions.get(s.sessionId)).toMatchObject({ status: 'abandoned', paymentMethod: null });
  });

  it('gives credits back when the answer got lost and the guest paid staff instead', async () => {
    const { c, state, start, code, credits } = await setup();
    const s = start();
    const qr = code('DDDD2222');
    const real = c.delivery.cloud.spendCredits.bind(c.delivery.cloud);
    c.delivery.cloud.spendCredits = async (...a) => {
      await real(...a);
      state.offline = true;
      return c.delivery.cloud.creditBalance(a[0], a[1], { payCodeHash: 'x' }) as never;
    };
    await expect(c.credits.payAtBooth(s.sessionId, 1, qr)).rejects.toThrow('No internet');
    expect(credits()).toBe(370);
    // Another amount could be a second charge, so credits are no longer offered for it.
    await expect(c.credits.payAtBooth(s.sessionId, 2, qr)).rejects.toThrow('pay our staff');
    c.credits.staffPaid(s.sessionId, 1, 'cash');
    state.offline = false;
    await c.sales.kick();
    expect(credits()).toBe(550);
    expect(c.sessions.get(s.sessionId).paymentMethod).toBe('cash');
  });

  it('offers a paid session again, even without photos', async () => {
    const { c, start } = await setup();
    const unpaid = start();
    expect(c.sessions.interrupted()).toBeNull();
    c.credits.staffPaid(unpaid.sessionId, 2, 'cash');
    expect(c.sessions.interrupted()).toMatchObject({ sessionId: unpaid.sessionId, photosTaken: 0, paid: true });
    expect(c.sessions.resume(unpaid.sessionId).session).toMatchObject({ paid: true, quantity: 2, product: { priceCentavos: 18000 } });
  });
});
