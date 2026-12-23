import { describe, expect, it } from 'vitest';
import { toRecord } from '../../src/main/services/salesSyncService';
import { movePan, fitRect, panRect } from '../../src/shared/render/geometry';
import { customizationSchema } from '../../src/shared/schemas/session';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import { contrastWithWhite, guestTheme, readable } from '../../src/renderer/kiosk/guestTheme';
import { testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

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

function strip(c: C, spots = 2) {
  const f = c.templates.listFormats().find((x) => x.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1', orientation: 'portrait', widthPx: f.widthPx, heightPx: f.heightPx, dpi: f.dpi, bleedPx: f.bleedPx, safePx: f.safePx, background: '#FFF9F0',
    layers: Array.from({ length: spots }, (_, i) => i + 1).map((n) => ({
      id: `p${n}`, name: `Photo ${n}`, type: 'photo' as const, x: 40, y: 40 + n * 300, w: 520, h: 420, rotation: 0, opacity: 1, visible: true, locked: false,
      captureIndex: n, mask: 'rect' as const, cornerRadius: 0, fit: 'cover' as const, placeholderColor: '#E3F6F3'
    }))
  };
  const t = c.templates.save(null, { meta: { name: `DEMO Strip ${spots}`, description: '', collectionId: null, visibility: 'public' }, formatId: f.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` }, actor);
  c.templates.setStatus(t.id, 'enabled', actor);
  return t;
}

const none = customizationSchema.parse({});

describe('another design after the photos', () => {
  it('keeps the photos and the number of photos taken', () => {
    const c = testContainer();
    const three = strip(c, 3);
    const two = strip(c, 2);
    const s = c.sessions.start(three.id);
    for (let i = 1; i <= s.config.shotsToTake; i++) c.sessions.savePhoto(s.sessionId, i, jpeg());
    const to = c.sessions.changeDesign(s.sessionId, two.id);
    expect(to.template.id).toBe(two.id);
    expect(to.template.captureOrder).toEqual([1, 2]);
    expect(to.config.shotsToTake).toBe(s.config.shotsToTake);
    c.sessions.complete(s.sessionId, { ...none, arrangement: [3, 1] }, png(600, 1800));
    expect(c.sessions.get(s.sessionId).templateName).toBe('DEMO Strip 2');
  });

  it('refuses a design that is not on offer or needs more photos', () => {
    const c = testContainer();
    const two = strip(c, 2);
    const four = strip(c, 4);
    const t = c.settings.get('touristMode');
    c.settings.update('touristMode', { ...t, sessionConfig: { ...t.sessionConfig, shotsToTake: 2 } }, actor);
    const s = c.sessions.start(two.id);
    expect(() => c.sessions.changeDesign(s.sessionId, four.id)).toThrow(/more photos/);
    c.templates.setStatus(four.id, 'disabled', actor);
    expect(() => c.sessions.changeDesign(s.sessionId, four.id)).toThrow(/not available/);
  });
});

describe('more than one set of prints', () => {
  it('multiplies the price and the copies, also in the sales record', () => {
    const c = testContainer();
    const t = strip(c);
    const p = c.products.save(null, { name: 'DEMO strips', description: '', kind: 'strip', formatId: t.formatId, priceCentavos: 18000, copies: 2 }, actor);
    c.products.setStatus(p.id, 'active', actor);
    const s = c.sessions.start(t.id, p.id);
    expect(c.printing.plan(s.sessionId)).toEqual({ copies: 2, perSheet: 2 });
    for (let i = 1; i <= s.config.shotsToTake; i++) c.sessions.savePhoto(s.sessionId, i, jpeg());
    c.sessions.complete(s.sessionId, none, png(600, 1800), 3);
    const d = c.sessions.get(s.sessionId);
    expect([d.priceCentavos, d.productName]).toEqual([54000, 'DEMO strips × 3']);
    const sale = toRecord(c.repos.sessions.get(s.sessionId)!);
    expect([sale.priceCentavos, sale.copies, sale.productName]).toEqual([54000, 6, 'DEMO strips']);
    expect(c.printing.guestState(s.sessionId)).toBe('none');
  });

  it('shows and prints two strips a set, even when the product says 1 copy', async () => {
    const c = testContainer();
    const t = strip(c);
    const p = c.products.save(null, { name: 'DEMO strips', description: '', kind: 'strip', formatId: t.formatId, priceCentavos: 18000, copies: 1 }, actor);
    c.products.setStatus(p.id, 'active', actor);
    const s = c.sessions.start(t.id, p.id);
    expect(c.printing.plan(s.sessionId)).toEqual({ copies: 2, perSheet: 2 }); // no printer chosen yet
    c.printing.attach({ list: async () => [{ name: 'Canon_SELPHY_CP1500', displayName: 'Canon SELPHY CP1500', description: '', isDefault: true, status: '' }], print: async () => {} }, () => {});
    const [printer] = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    c.printing.setRoutes('tourist', [{ formatId: t.formatId, printerId: printer!.id }], actor);
    expect(c.printing.plan(s.sessionId)).toEqual({ copies: 2, perSheet: 2 });
    for (let i = 1; i <= s.config.shotsToTake; i++) c.sessions.savePhoto(s.sessionId, i, jpeg());
    c.sessions.complete(s.sessionId, none, png(600, 1800), 2);
    const job = c.printing.jobsForSession(s.sessionId).find((j) => j.reason === 'session') ?? c.printing.printSession(s.sessionId, 'session', actor);
    expect(job.sheets).toBe(2); // two sets, two sheets
  });

  it('is only for products', () => {
    const c = testContainer();
    const s = c.sessions.start(strip(c).id);
    for (let i = 1; i <= s.config.shotsToTake; i++) c.sessions.savePhoto(s.sessionId, i, jpeg());
    expect(() => c.sessions.complete(s.sessionId, none, png(600, 1800), 2)).toThrow(/products/);
  });
});

describe('zoom and move a photo', () => {
  it('stays inside the photo', () => {
    const whole = fitRect(1920, 1080, 0, 0, 400, 300, 'cover');
    expect(panRect(whole, 1920, 1080, { zoom: 1, x: 0, y: 0 })).toEqual(whole);
    for (const x of [-1, 0, 1]) {
      const r = panRect(whole, 1920, 1080, { zoom: 2, x, y: -x });
      expect(r.sx).toBeGreaterThanOrEqual(0);
      expect(r.sx + r.sw).toBeLessThanOrEqual(1920);
      expect(r.sy).toBeGreaterThanOrEqual(0);
      expect(r.sy + r.sh).toBeLessThanOrEqual(1080);
    }
  });

  it('follows the finger and stops at the edge', () => {
    const start = { zoom: 2, x: 0, y: 0 };
    const p = movePan(1920, 1080, 400, 300, start, 20, 0);
    const before = panRect(fitRect(1920, 1080, 0, 0, 400, 300, 'cover'), 1920, 1080, start);
    const after = panRect(fitRect(1920, 1080, 0, 0, 400, 300, 'cover'), 1920, 1080, p);
    expect(((before.sx - after.sx) / after.sw) * 400).toBeCloseTo(20);
    expect(movePan(1920, 1080, 400, 300, start, 9999, -9999)).toEqual({ zoom: 2, x: 1, y: -1 });
    // Without zoom, a photo that already fits its height can't move up or down.
    expect(movePan(1920, 1080, 400, 300, { zoom: 1, x: 0, y: 0 }, 0, 50).y).toBe(0);
  });
});

describe('guest colors', () => {
  it('keeps white text readable on any color the owner picks', () => {
    for (const color of ['#FFEEAA', '#F7931E', '#03AE9E', '#FFFFFF', '#00265C']) expect(contrastWithWhite(readable(color))).toBeGreaterThanOrEqual(4.5);
    expect(readable('#00265C').toLowerCase()).toBe('#00265c');
    expect(guestTheme({ primaryColor: '#03AE9E', accentColor: '#F7931E' })).toHaveProperty('--g-hot', '#c9285f');
  });
});
