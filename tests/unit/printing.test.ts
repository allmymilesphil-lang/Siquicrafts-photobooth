import { describe, expect, it } from 'vitest';
import { DEFAULT_PERMISSIONS, type TemplateLayout } from '../../src/shared/schemas/template';
import type { SheetSpec, SystemPrinter } from '../../src/shared/schemas/printing';
import { detectModel } from '../../src/main/services/printService';
import { sheetHtml } from '../../src/main/printing/sheet';
import { OLD_EVENT_BOOTH } from '../../src/shared/schemas/event';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const jpeg = () => {
  const b = Buffer.alloc(64);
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

function setup(opts: { autoPrint?: boolean } = {}) {
  const c = testContainer();
  setupOwner(c);
  const printed: SheetSpec[] = [];
  let fail: string | null = null;
  const system: SystemPrinter[] = [
    { name: 'EPSON_L8050_Series', displayName: 'EPSON L8050 Series', description: '', isDefault: true, status: '' },
    { name: 'Canon_SELPHY_CP1500', displayName: 'Canon SELPHY CP1500', description: '', isDefault: false, status: '' }
  ];
  c.printing.attach(
    {
      list: async () => system,
      print: async (s) => {
        if (fail) throw new Error(fail);
        printed.push(s);
      }
    },
    () => {}
  );
  if (opts.autoPrint !== undefined) {
    const t = c.settings.get('touristMode');
    c.settings.update('touristMode', { ...t, sessionConfig: { ...t.sessionConfig, autoPrint: opts.autoPrint } }, actor);
  }
  const strip = c.templates.listFormats().find((f) => f.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1',
    orientation: 'portrait',
    widthPx: strip.widthPx,
    heightPx: strip.heightPx,
    dpi: strip.dpi,
    bleedPx: 0,
    safePx: strip.safePx,
    background: '#FFF9F0',
    layers: [
      { id: 'p1', name: 'Photo 1', type: 'photo', x: 40, y: 40, w: 520, h: 420, rotation: 0, opacity: 1, visible: true, locked: false, captureIndex: 1, mask: 'rect', cornerRadius: 0, fit: 'cover', placeholderColor: '#E3F6F3' }
    ]
  };
  const tpl = c.templates.save(
    null,
    { meta: { name: 'DEMO Strip', description: '', collectionId: null, visibility: 'public' }, formatId: strip.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` },
    actor
  );
  c.templates.setStatus(tpl.id, 'enabled', actor);
  const session = (productId: string | null = null) => {
    const s = c.sessions.start(tpl.id, productId);
    c.sessions.savePhoto(s.sessionId, 1, jpeg());
    c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(600, 1800));
    return s;
  };
  return { c, printed, strip, tpl, session, setFail: (m: string | null) => (fail = m) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('products', () => {
  it('starts products inactive, never seeds prices, and keeps badges off until configured', () => {
    const { c, strip } = setup();
    expect(c.products.list()).toEqual([]);
    const p = c.products.save(null, { name: '2×6 photo strip', kind: 'strip', formatId: strip.id, priceCentavos: 20000, copies: 2 }, actor);
    expect(p).toMatchObject({ status: 'inactive', priceCentavos: 20000, copies: 2 });
    expect(c.products.setStatus(p.id, 'active', actor).status).toBe('active');
    expect(() => c.products.save(null, { name: '2×6 PHOTO STRIP', kind: 'strip', formatId: strip.id, priceCentavos: 1, copies: 1 }, actor)).toThrow(/exists/);
    expect(() => c.products.save(null, { name: 'Bad', kind: 'strip', formatId: strip.id, priceCentavos: -5, copies: 1 }, actor)).toThrow();
    const badge = c.products.save(null, { name: 'Badge', kind: 'badge', formatId: strip.id, priceCentavos: 5000, copies: 1 }, actor);
    expect(() => c.products.setStatus(badge.id, 'active', actor)).toThrow(/Badges and magnets/);
  });

  it('requires a product when products exist, and matches designs to its print size', () => {
    const { c, strip, tpl } = setup();
    const r4 = c.templates.listFormats().find((f) => f.kind === 'photo')!;
    const p = c.products.save(null, { name: '4R photo', kind: 'photo', formatId: r4.id, priceCentavos: 25000, copies: 1 }, actor);
    c.products.setStatus(p.id, 'active', actor);
    expect(() => c.sessions.start(tpl.id, null)).toThrow(/Choose a product/);
    expect(() => c.sessions.start(tpl.id, p.id)).toThrow(/does not fit/);
    const sp = c.products.save(null, { name: 'Strip', kind: 'strip', formatId: strip.id, priceCentavos: 20000, copies: 2 }, actor);
    c.products.setStatus(sp.id, 'active', actor);
    const s = c.sessions.start(tpl.id, sp.id);
    expect(s.product).toMatchObject({ name: 'Strip', priceCentavos: 20000, copies: 2 });
    expect(c.sessions.get(s.sessionId)).toMatchObject({ productName: 'Strip', priceCentavos: 20000 });
  });

  it('lets an event offer only chosen products', () => {
    const { c, strip } = setup();
    const a = c.products.save(null, { name: 'Strip A', kind: 'strip', formatId: strip.id, priceCentavos: 20000, copies: 1 }, actor);
    const b = c.products.save(null, { name: 'Strip B', kind: 'strip', formatId: strip.id, priceCentavos: 25000, copies: 2 }, actor);
    for (const p of [a, b]) c.products.setStatus(p.id, 'active', actor);
    const ev = c.events.create(eventInput(c, { booth: OLD_EVENT_BOOTH }), actor);
    expect(c.products.available({ mode: 'event', eventId: ev.id }).length).toBe(2);
    c.products.setEventProducts(ev.id, [b.id], actor);
    expect(c.products.available({ mode: 'event', eventId: ev.id }).map((p) => p.name)).toEqual(['Strip B']);
  });
});

describe('printers and print queue', () => {
  it('recognizes the two SiquiCrafts printers and suggests paper setups', async () => {
    expect(detectModel('EPSON L8050 Series')).toBe('epson-l8050');
    expect(detectModel('Canon SELPHY CP1500')).toBe('canon-selphy-cp1500');
    expect(detectModel('HP LaserJet')).toBe('other');
    const { c, strip } = setup();
    const ps = await c.printing.addPrinter('EPSON_L8050_Series', actor);
    const epson = ps.find((p) => p.model === 'epson-l8050')!;
    expect(epson.connected).toBe(true);
    const stripProfile = epson.profiles.find((p) => p.formatId === strip.id)!;
    expect(stripProfile).toMatchObject({ paperWidthMm: 101.6, paperHeightMm: 152.4, perSheet: 2, fit: 'exact', confirmedAt: null });
    const all = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    const selphy = all.find((p) => p.model === 'canon-selphy-cp1500')!;
    expect(selphy.profiles.find((p) => p.formatId === strip.id)).toMatchObject({ paperWidthMm: 100, paperHeightMm: 148, perSheet: 2, fit: 'scale' });
    await expect(c.printing.addPrinter('Not_Here', actor)).rejects.toThrow(/not connected/);
    await expect(c.printing.saveProfile({ ...stripProfile, paperWidthMm: 90 }, actor)).rejects.toThrow(/does not fit/);
  });

  it('confirming a profile is reset when its paper setup changes', async () => {
    const { c, strip } = setup();
    const [epson] = await c.printing.addPrinter('EPSON_L8050_Series', actor);
    const prof = epson!.profiles.find((p) => p.formatId === strip.id)!;
    let list = await c.printing.confirmProfile(prof.id, true, actor);
    expect(list[0]!.profiles.find((p) => p.id === prof.id)!.confirmedAt).not.toBeNull();
    list = await c.printing.saveProfile({ ...prof, borderless: false }, actor);
    expect(list[0]!.profiles.find((p) => p.id === prof.id)!.confirmedAt).toBeNull();
  });

  it('routes per event, prints once automatically, and protects against duplicates', async () => {
    const { c, printed, strip, session } = setup({ autoPrint: true });
    const ps = await c.printing.addPrinter('EPSON_L8050_Series', actor);
    const all = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    const epson = ps[0]!;
    const selphy = all.find((p) => p.model === 'canon-selphy-cp1500')!;

    const s1 = session();
    expect(() => c.printing.printSession(s1.sessionId, 'session', actor)).toThrow(/No printer is chosen/);

    c.printing.setRoutes('tourist', [{ formatId: strip.id, printerId: epson.id }], actor);
    const job = c.printing.printSession(s1.sessionId, 'session', actor);
    expect(job).toMatchObject({ copies: 1, sheets: 1, reason: 'session' });
    await flush();
    await flush();
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ printerSystemName: 'EPSON_L8050_Series', perSheet: 2, paperWidthMm: 101.6, copies: 1, fit: 'exact' });
    expect(c.printing.jobs()[0]!.status).toBe('completed');
    expect(() => c.printing.printSession(s1.sessionId, 'session', actor)).toThrow(/already sent/);
    c.printing.printSession(s1.sessionId, 'reprint', actor, 3);
    await flush();
    await flush();
    expect(printed[1]).toMatchObject({ copies: 2 }); // 3 strips at 2 per sheet = 2 sheets

    // An event can use the SELPHY for strips
    const ev = c.events.create(eventInput(c, { booth: OLD_EVENT_BOOTH }), actor);
    c.events.setStatus(ev.id, 'active', actor);
    c.printing.setRoutes(ev.id, [{ formatId: strip.id, printerId: selphy.id }], actor);
    c.mode.set({ mode: 'event', eventId: ev.id }, actor);
    const s2 = session();
    c.printing.printSession(s2.sessionId, 'session', actor);
    await flush();
    await flush();
    expect(printed[2]).toMatchObject({ printerSystemName: 'Canon_SELPHY_CP1500', paperWidthMm: 100, fit: 'scale' });
  });

  it('records failures and retries them', async () => {
    const { c, printed, strip, session, setFail } = setup();
    const [epson] = await c.printing.addPrinter('EPSON_L8050_Series', actor);
    c.printing.setRoutes('tourist', [{ formatId: strip.id, printerId: epson!.id }], actor);
    setFail('Printer is out of paper');
    const s = session();
    const job = c.printing.printSession(s.sessionId, 'session', actor);
    await flush();
    await flush();
    expect(c.printing.jobs()[0]).toMatchObject({ status: 'failed', error: 'Printer is out of paper', attempts: 1 });
    expect(() => c.printing.cancel(job.id, actor)).not.toThrow();
    expect(() => c.printing.retry(job.id, actor)).toThrow(/Only failed/);
    const job2 = c.printing.printSession(s.sessionId, 'reprint', actor);
    await flush();
    await flush();
    setFail(null);
    c.printing.retry(job2.id, actor);
    await flush();
    await flush();
    expect(printed).toHaveLength(1);
    expect(c.printing.jobs().find((j) => j.id === job2.id)).toMatchObject({ status: 'completed', attempts: 2 });
  });

  it('cannot route a size to a printer without a paper setup', async () => {
    const { c } = setup();
    const [epson] = await c.printing.addPrinter('EPSON_L8050_Series', actor);
    const square = c.templates.saveFormat(null, { name: 'Square', kind: 'square', widthMm: 101.6, heightMm: 101.6, dpi: 300, bleedMm: 0, safeMm: 3, notes: '' }, actor);
    expect(() => c.printing.setRoutes('tourist', [{ formatId: square.id, printerId: epson!.id }], actor)).toThrow(/no paper setup/);
  });
});

describe('print sheet', () => {
  const base: SheetSpec = { printerSystemName: 'x', paperWidthMm: 101.6, paperHeightMm: 152.4, perSheet: 2, fit: 'exact', itemWidthMm: 50.8, itemHeightMm: 152.4, copies: 1, imagePath: '' };
  it('lays two strips side by side at exact size', () => {
    const html = sheetHtml(base, 'data:image/png;base64,AAAA');
    expect(html).toContain('@page { size: 101.6mm 152.4mm; margin: 0; }');
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('width:50.8mm;height:152.4mm;');
  });
  it('scales or crops for SELPHY paper and draws a test outline', () => {
    expect(sheetHtml({ ...base, paperWidthMm: 100, paperHeightMm: 148, fit: 'scale' }, 'data:image/png;base64,AAAA')).toContain('object-fit:contain');
    expect(sheetHtml({ ...base, perSheet: 1, fit: 'crop' }, 'data:image/png;base64,AAAA')).toContain('object-fit:cover');
    const t = sheetHtml({ ...base, test: true }, null);
    expect(t).toContain('SiquiCrafts test print');
    expect(t).not.toContain('<img');
  });
});

describe('Pocket Memories sizes', () => {
  it('adds the two sizes, suggests real-size grids on the SELPHY and lays out 8 or 4 per sheet', async () => {
    const { c } = setup();
    const fs = c.templates.listFormats();
    const mini = fs.find((f) => f.widthMm === 24 && f.heightMm === 72)!;
    const card = fs.find((f) => f.widthMm === 48 && f.heightMm === 72)!;
    expect(mini).toMatchObject({ kind: 'strip', enabled: true });
    expect(card).toMatchObject({ kind: 'photo', enabled: true });
    const all = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    const selphy = all.find((p) => p.model === 'canon-selphy-cp1500')!;
    expect(selphy.profiles.find((p) => p.formatId === mini.id)).toMatchObject({ paperWidthMm: 100, paperHeightMm: 148, perSheet: 8, fit: 'exact', confirmedAt: null });
    expect(selphy.profiles.find((p) => p.formatId === card.id)).toMatchObject({ perSheet: 4, fit: 'exact' });
    const prof = selphy.profiles.find((p) => p.formatId === mini.id)!;
    await expect(c.printing.saveProfile({ ...prof, fit: 'scale' }, actor)).rejects.toThrow(/real size/);
    await expect(c.printing.saveProfile({ ...prof, paperWidthMm: 90 }, actor)).rejects.toThrow(/does not fit/);
    const html = sheetHtml({ printerSystemName: 'x', paperWidthMm: 100, paperHeightMm: 148, perSheet: 8, fit: 'exact', itemWidthMm: 24, itemHeightMm: 72, copies: 1, imagePath: '' }, 'data:image/png;base64,AAAA');
    expect(html.match(/<img /g)).toHaveLength(8);
    expect(html).toContain('.slot { width: 25mm; height: 74mm;');
    expect(html).toContain('width:24mm;height:72mm;');
    const cards = sheetHtml({ printerSystemName: 'x', paperWidthMm: 100, paperHeightMm: 148, perSheet: 4, fit: 'exact', itemWidthMm: 48, itemHeightMm: 72, copies: 1, imagePath: '' }, 'data:image/png;base64,AAAA');
    expect(cards.match(/<img /g)).toHaveLength(4);
    expect(cards).toContain('.slot { width: 50mm; height: 74mm;');
  });

  it('gives printers added earlier the new paper setups without touching their own', async () => {
    const { c, strip } = setup();
    const [p] = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
    const mini = c.templates.listFormats().find((f) => f.widthMm === 24)!;
    const miniProfile = p!.profiles.find((x) => x.formatId === mini.id)!;
    c.printing.deleteProfile(miniProfile.id, actor);
    const stripProfile = p!.profiles.find((x) => x.formatId === strip.id)!;
    await c.printing.saveProfile({ ...stripProfile, offsetXMm: 1, scalePct: 102 }, actor);
    c.printing.addMissingSuggestions();
    const after = (await c.printing.listPrinters())[0]!;
    expect(after.profiles.find((x) => x.formatId === mini.id)).toMatchObject({ perSheet: 8 });
    expect(after.profiles.find((x) => x.formatId === strip.id)).toMatchObject({ offsetXMm: 1, scalePct: 102 });
  });
});

describe('print fine-tuning', () => {
  it('shifts and enlarges the printed page only when set', async () => {
    const { sheetHtml } = await import('../../src/main/printing/sheet');
    const base = { printerSystemName: 'p', paperWidthMm: 100, paperHeightMm: 148, perSheet: 2 as const, fit: 'scale' as const, itemWidthMm: 50.8, itemHeightMm: 152.4, copies: 1, imagePath: '', test: true };
    expect(sheetHtml(base, null)).not.toContain('transform:');
    const html = sheetHtml({ ...base, offsetXMm: -1.5, offsetYMm: 0, scalePct: 102 }, null);
    expect(html).toContain('translate(-1.5mm, 0mm) scale(1.02)');
  });
});

describe('4R landscape designs', () => {
  const base: SheetSpec = { printerSystemName: 'x', paperWidthMm: 100, paperHeightMm: 148, perSheet: 1, fit: 'crop', itemWidthMm: 101.6, itemHeightMm: 152.4, copies: 1, imagePath: '' };
  it('turns the picture inside the paper without changing its proportions', () => {
    const html = sheetHtml({ ...base, rotate: true }, 'data:image/png;base64,AAAA');
    expect(html).toContain('rotate(90deg)');
    expect(html).toContain('width:148mm;height:100mm;object-fit:cover;');
    const exact = sheetHtml({ ...base, paperWidthMm: 101.6, paperHeightMm: 152.4, fit: 'exact', rotate: true }, 'data:image/png;base64,AAAA');
    expect(exact).toContain('width:152.4mm;height:101.6mm;');
    expect(sheetHtml(base, 'data:image/png;base64,AAAA')).not.toContain('rotate(');
  });

  it('is detected from the saved print, and portrait prints are left alone', async () => {
    const { c, printed, session, strip } = setup();
    const r4 = c.templates.listFormats().find((f) => f.widthMm === 101.6)!;
    const selphy = (await c.printing.addPrinter('Canon_SELPHY_CP1500', actor)).find((p) => p.model === 'canon-selphy-cp1500')!;
    c.printing.setRoutes('tourist', [strip, r4].map((f) => ({ formatId: f.id, printerId: selphy.id })), actor);
    const make = (orientation: 'portrait' | 'landscape') => {
      const [w, h] = orientation === 'portrait' ? [1200, 1800] : [1800, 1200];
      const layout: TemplateLayout = {
        schema: 'sqc-template@1', orientation, widthPx: w, heightPx: h, dpi: 300, bleedPx: 0, safePx: r4.safePx, background: '#FFFFFF',
        layers: [{ id: 'p1', name: 'Photo 1', type: 'photo', x: 48, y: 48, w: 900, h: 900, rotation: 0, opacity: 1, visible: true, locked: false, captureIndex: 1, mask: 'rect', cornerRadius: 0, fit: 'cover', placeholderColor: '#E3F6F3' }]
      };
      const t = c.templates.save(null, { meta: { name: `DEMO ${orientation}`, description: '', collectionId: null, visibility: 'public' }, formatId: r4.id, layout, permissions: DEFAULT_PERMISSIONS, note: '', previewPng: `data:image/png;base64,${PNG_1x1}` }, actor);
      c.templates.setStatus(t.id, 'enabled', actor);
      const s = c.sessions.start(t.id, null);
      c.sessions.savePhoto(s.sessionId, 1, jpeg());
      c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original' }, png(w, h));
      return s.sessionId;
    };
    for (const id of [make('landscape'), make('portrait'), session().sessionId]) {
      c.printing.printSession(id, 'reprint', actor);
      for (let i = 0; i < 5; i++) await flush();
    }
    expect(printed.map((s) => !!s.rotate)).toEqual([true, false, false]);
  });
});
