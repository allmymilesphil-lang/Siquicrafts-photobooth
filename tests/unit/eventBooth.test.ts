import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { sheetHtml } from '../../src/main/printing/sheet';
import { composeDesign, formatForLayout } from '../../src/renderer/admin/events/composeDesign';
import { NEW_EVENT_BOOTH, OLD_EVENT_BOOTH, type EventBooth } from '../../src/shared/schemas/event';
import { DEFAULT_DESIGN_OPTIONS } from '../../src/shared/schemas/eventDesign';
import type { SheetSpec, SystemPrinter } from '../../src/shared/schemas/printing';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const png = (w: number, h: number) => {
  const b = Buffer.alloc(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
};
const jpeg = () => {
  const b = Buffer.alloc(64);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80]);
  return b.toString('base64');
};
const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

async function setup(booth: Partial<EventBooth> = {}, layoutId = 'event-landscape-hero-2', printQuantity = 2) {
  const c = testContainer();
  setupOwner(c);
  const printed: SheetSpec[] = [];
  const system: SystemPrinter[] = [{ name: 'Canon_SELPHY_CP1500', displayName: 'Canon SELPHY CP1500', description: '', isDefault: true, status: '' }];
  c.printing.attach({ list: async () => system, print: async (s) => void printed.push(s) }, () => {});
  const base = eventInput(c);
  const event = c.events.create({ ...base, booth: { ...NEW_EVENT_BOOTH, ...booth }, sessionConfig: { ...base.sessionConfig, shotsToTake: 6, printQuantity } }, actor);
  const format = formatForLayout(c.templates.listFormats(), layoutId)!;
  const layout = composeDesign(format, layoutId, null, DEFAULT_DESIGN_OPTIONS, event, null);
  const design = c.eventDesigns.save(event.id, null, { layoutId, themeId: null, look: null, options: DEFAULT_DESIGN_OPTIONS, layout, previewPng: `data:image/png;base64,${png(1, 1)}` }, actor);
  // A product on sale must not matter to an event with prints included.
  const product = c.products.save(null, { name: 'Photo', kind: 'photo', formatId: format.id, priceCentavos: 10000, copies: 1 }, actor);
  c.products.setStatus(product.id, 'active', actor);
  c.events.setStatus(event.id, 'active', actor);
  c.mode.set({ mode: 'event', eventId: event.id }, actor);
  return { c, event, design, format, printed, product };
}
const custom = { customerName: '', personalMessage: '', color: null, filter: 'original', showDate: true };

describe('booth flow of an event', () => {
  it('takes exactly the photos of the layout, plus the extra shots chosen', async () => {
    const { c, design } = await setup();
    const s = c.sessions.start(design.templateId);
    expect([s.config.shotsToTake, s.product]).toEqual([3, null]);
    const extra = await setup({ extraShots: 2 });
    expect(extra.c.sessions.start(extra.design.templateId).config.shotsToTake).toBe(5);
    const most = await setup({ extraShots: 7 });
    expect(most.c.sessions.start(most.design.templateId).config.shotsToTake).toBe(8);
    const fixed = await setup({ photoCount: 'fixed' });
    expect(fixed.c.sessions.start(fixed.design.templateId).config.shotsToTake).toBe(6);
  });

  it('includes prints: no product step, and the default number of prints', async () => {
    const { c, event, design, format, printed } = await setup();
    expect(c.products.available({ mode: 'event', eventId: event.id })).toEqual([]);
    expect(c.products.available({ mode: 'tourist', eventId: null })).toHaveLength(1);
    const [printer] = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    c.printing.setRoutes(event.id, [{ formatId: format.id, printerId: printer!.id }], actor);
    const s = c.sessions.start(design.templateId);
    for (const i of [1, 2, 3]) c.sessions.savePhoto(s.sessionId, i, jpeg());
    c.sessions.complete(s.sessionId, custom as never, png(1800, 1200));
    expect(c.printing.printSession(s.sessionId, 'session', actor)).toMatchObject({ copies: 2, sheets: 2 });
    await flush();
    expect(printed[0]).toMatchObject({ copies: 2, rotate: true });

    const priced = await setup({ prints: 'products' });
    expect(() => priced.c.sessions.start(priced.design.templateId)).toThrow(/Choose a product/);
  });

  it('uses the stamp only when both the booth and the event allow it', async () => {
    for (const [event, booth, on] of [[true, true, true], [false, true, false], [true, false, false]] as const) {
      const { c } = await setup({ passportStamp: event });
      c.settings.update('kiosk', { ...c.settings.get('kiosk'), passportStamp: booth }, actor);
      expect(c.kiosk.config().passportStamp).toBe(on);
    }
  });

  it('copies the settings to a duplicate, and leaves events from before this version alone', async () => {
    const { c, event } = await setup({ extraShots: 3, passportStamp: true });
    expect(c.events.duplicate(event.id, actor).booth).toEqual({ ...NEW_EVENT_BOOTH, extraShots: 3, passportStamp: true });
    c.db.run("UPDATE events SET booth_json = '{}' WHERE id = ?", [event.id]);
    expect(c.events.get(event.id).booth).toEqual(OLD_EVENT_BOOTH);
  });
});

describe('print preview and test print of an event design', () => {
  it('shows and prints the sheet of the printer the event uses', async () => {
    const { c, event, design, format, printed } = await setup();
    expect(() => c.printing.previewDesign(design.id, png(1000, 667))).toThrow(/No printer is chosen/);
    const [printer] = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    c.printing.setRoutes(event.id, [{ formatId: format.id, printerId: printer!.id }], actor);
    const p = printer!.profiles.find((x) => x.formatId === format.id)!;
    const { id: _i, confirmedAt: _c, formatName: _f, ...input } = p as typeof p & { formatName?: string };
    c.printing.saveProfile({ ...input, cutGuides: true } as never, actor);
    const preview = c.printing.previewDesign(design.id, png(1000, 667));
    expect(preview).toMatchObject({ printerName: 'Canon SELPHY CP1500', paperWidthMm: 100, paperHeightMm: 148, cutGuides: true, connected: true });
    expect(preview.html).toContain('class="turned"');

    expect(c.printing.printDesignTest(design.id, png(1800, 1200), actor)).toMatchObject({ reason: 'test', copies: 1 });
    await flush();
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ rotate: true, cutGuides: true, copies: 1 });
    expect(printed[0]!.test).toBeUndefined();
    expect(existsSync(printed[0]!.imagePath)).toBe(true);
    expect(() => c.printing.printDesignTest(design.id, jpeg(), actor)).toThrow(/PNG/);
  });

  it('draws cut guides between prints, or around a print smaller than the paper', () => {
    const base: SheetSpec = { printerSystemName: 'x', paperWidthMm: 101.6, paperHeightMm: 152.4, perSheet: 2, fit: 'exact', itemWidthMm: 50.8, itemHeightMm: 152.4, copies: 1, imagePath: '' };
    const count = (s: SheetSpec) => (sheetHtml(s, 'data:image/png;base64,AAAA').match(/<i class="cut/g) ?? []).length;
    expect(count(base)).toBe(0);
    expect(count({ ...base, cutGuides: true })).toBe(1);
    expect(count({ ...base, perSheet: 8, fit: 'scale', cutGuides: true })).toBe(4);
    expect(count({ ...base, perSheet: 1, paperWidthMm: 210, paperHeightMm: 297, cutGuides: true })).toBe(1);
    expect(count({ ...base, perSheet: 1, fit: 'crop', cutGuides: true })).toBe(0);
  });
});
