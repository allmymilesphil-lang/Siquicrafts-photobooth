import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetSpec } from '../../src/shared/schemas/printing';
import { startFakeCloud, type FakeCloud } from '../e2e/fakeCloud.mjs';
import { setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const STRIP = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
const box = { available: () => true, encrypt: (s: string) => `enc:${Buffer.from(s).toString('hex')}`, decrypt: (s: string) => Buffer.from(s.slice(4), 'hex').toString() };
const ID = '0b8f3a52-6f0e-4c37-9d1b-2f0d7c9e1a11';

let cloud: FakeCloud | null = null;
afterEach(async () => {
  await cloud?.close();
  cloud = null;
});

async function setup(opts: { printer?: boolean } = {}) {
  cloud = await startFakeCloud();
  const c = testContainer({ secretBox: box, fetch: (url, init) => fetch(url, init) });
  setupOwner(c);
  c.settings.update('cloud', { projectUrl: cloud.url, publishableKey: 'sb_publishable_test', downloadPageUrl: 'https://siquicraft.example/photos.html' }, actor);
  const printed: SheetSpec[] = [];
  c.printing.attach(
    { list: async () => [{ name: 'Canon_SELPHY_CP1500', displayName: 'Canon SELPHY CP1500', description: '', isDefault: true, status: '' }], print: async (s) => void printed.push(s) },
    () => {}
  );
  if (opts.printer !== false) {
    const printers = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    const strip = c.templates.listFormats().find((f) => f.kind === 'strip')!;
    c.printing.setRoutes('tourist', [{ formatId: strip.id, printerId: printers[0]!.id }], actor);
  }
  cloud.state.printOrders.push({
    id: ID, orderNo: 2, productName: 'Own photo strips', qty: 1, status: 'received', customerName: 'Rica', total: 200, paid: 200,
    createdAt: '2026-12-21T19:22:00.000Z', strip: STRIP
  });
  return { c, cloud: cloud!, printed };
}

describe('App print orders', () => {
  it('asks to connect the booth first', async () => {
    const { c } = await setup();
    const info = await c.printOrders.list();
    expect(info.state).toBe('not_connected');
    await expect(c.printOrders.print(ID, actor)).rejects.toThrow('Connect this booth');
  });

  it('lists open orders without phone or email and prints the strip twice per SELPHY sheet', async () => {
    const { c, cloud, printed } = await setup();
    await c.delivery.connect({ boothName: 'Paliton booth', email: cloud.owner.email, password: cloud.owner.password }, actor);
    const info = await c.printOrders.list();
    expect(info.state).toBe('ok');
    expect(info.printerName).toBe('Canon SELPHY CP1500');
    expect(info.orders).toHaveLength(1);
    expect(info.orders[0]).toMatchObject({ label: 'SQP-0002', sheets: 1, status: 'received', customerName: 'Rica', lastJob: null });

    const job = await c.printOrders.print(ID, actor);
    expect(job).toMatchObject({ reason: 'order', shortCode: 'SQP-0002', copies: 2, sheets: 1, orderId: ID });
    await c.printing.kick();
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ perSheet: 2, copies: 1, paperWidthMm: 100, paperHeightMm: 148 });
    expect(existsSync(printed[0]!.imagePath)).toBe(true);
    expect(readFileSync(printed[0]!.imagePath).toString('base64')).toBe(STRIP);
    // Studio sees it as printing, then ready for pickup.
    expect(cloud.state.printOrders[0]!.status).toBe('printing');
    const after = await c.printOrders.setStatus(ID, 'ready', actor);
    expect(cloud.state.printOrders[0]!.status).toBe('ready');
    expect(after.orders[0]).toMatchObject({ status: 'ready', lastJob: { status: 'completed' } });
    expect(c.printing.jobs()[0]).toMatchObject({ reason: 'order', shortCode: 'SQP-0002' });
  });

  it('refuses to print without a strip printer, and closed orders disappear', async () => {
    const { c, cloud } = await setup({ printer: false });
    await c.delivery.connect({ boothName: 'Paliton booth', email: cloud.owner.email, password: cloud.owner.password }, actor);
    expect((await c.printOrders.list()).printerName).toBeNull();
    await expect(c.printOrders.print(ID, actor)).rejects.toThrow('No printer is chosen for 2×6 strips');
    cloud.state.printOrders[0]!.status = 'cancelled';
    expect((await c.printOrders.list()).orders).toHaveLength(0);
    await expect(c.printOrders.setStatus(ID, 'ready', actor)).rejects.toThrow('cancelled or closed');
  });
});
