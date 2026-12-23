import { describe, expect, it } from 'vitest';
import { EVENT_LAYOUTS } from '../../src/shared/eventLayouts';
import { fitFontSize } from '../../src/shared/render/geometry';
import { DEFAULT_DESIGN_OPTIONS, type DesignLook, type DesignOptions } from '../../src/shared/schemas/eventDesign';
import { DEFAULT_THEME_STYLE } from '../../src/shared/schemas/eventTheme';
import { layoutSchema, type TextLayer } from '../../src/shared/schemas/template';
import { composeDesign, designLines, formatForLayout, type DesignEvent } from '../../src/renderer/admin/events/composeDesign';
import { buildLayout, startersFor } from '../../src/renderer/admin/templates/starters';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const LOGO = { assetId: '0b5c1f3e-6b8a-4c55-9d7e-2f1a3b4c5d6e', width: 300, height: 200 };
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]).toString('base64')}`;
const details = { brideName: 'Ana', groomName: 'Ben', celebrant: 'Lola Maria', age: 18, message: 'Thank you for celebrating with us' };
const opts = (o: Partial<DesignOptions> = {}): DesignOptions => ({ ...DEFAULT_DESIGN_OPTIONS, ...o });

function setup() {
  const c = testContainer();
  setupOwner(c);
  const event = c.events.create(eventInput(c, { details }), actor);
  const formats = c.templates.listFormats();
  const add = (layoutId: string, o: Partial<DesignOptions> = {}, id: string | null = null, look: DesignLook | null = null, eventId = event.id) => {
    const layout = composeDesign(formatForLayout(formats, layoutId)!, layoutId, look, opts(o), c.events.get(eventId), null);
    return c.eventDesigns.save(eventId, id, { layoutId, themeId: null, look, options: opts(o), layout, previewPng: PNG }, actor);
  };
  return { c, event, formats, add };
}

describe('composing an event design', () => {
  it('fits every layout: photos unmoved, words and logo inside the safe margin, whatever the position', () => {
    const { formats, event } = setup();
    const places = [
      opts(),
      opts({ headline: 'couple', showAge: true, showVenue: true, showMessage: true, textSizePct: 200, logo: { show: true, place: 'beside', sizePct: 15 } }),
      opts({ align: 'left', moveRightMm: 40, moveDownMm: 40, logo: { show: true, place: 'top-left', sizePct: 100 } }),
      opts({ align: 'right', moveRightMm: -40, moveDownMm: -40, showMessage: true }),
      opts({ moveRightMm: 40, moveDownMm: -10 })
    ];
    for (const { id } of EVENT_LAYOUTS) {
      const f = formatForLayout(formats, id)!;
      const plain = buildLayout(f, startersFor(f).find((s) => s.id === id)!);
      const spots = (l: typeof plain) => l.layers.flatMap((x) => (x.type === 'photo' ? [[x.captureIndex, x.x, x.y, x.w, x.h]] : []));
      for (const o of places) {
        const l = layoutSchema.parse(composeDesign(f, id, null, o, event, LOGO));
        expect(spots(l)).toEqual(spots(plain));
        for (const x of l.layers.filter((y) => y.type === 'text' || y.type === 'image')) {
          expect(x.x, id).toBeGreaterThanOrEqual(l.safePx);
          expect(x.y, id).toBeGreaterThanOrEqual(l.safePx);
          expect(x.x + x.w, id).toBeLessThanOrEqual(l.widthPx - l.safePx);
          expect(x.y + x.h, id).toBeLessThanOrEqual(l.heightPx - l.safePx);
        }
      }
      expect(composeDesign(f, id, null, places[1]!, event, LOGO)).toEqual(composeDesign(f, id, null, places[1]!, event, LOGO));
    }
  });

  it('prints the chosen words and styles', () => {
    const { formats, event } = setup();
    const e: DesignEvent = { ...event, location: 'Siquijor Hall' };
    expect(designLines(e, opts({ headline: 'couple', showAge: true, showVenue: true, showMessage: true }))).toEqual({ headline: 'Ana & Ben', message: details.message, info: '18th Birthday  ·  February 14, 2027  ·  Siquijor Hall' });
    for (const [age, words] of [[1, '1st'], [2, '2nd'], [11, '11th'], [23, '23rd'], [70, '70th'], [101, '101st'], [112, '112th']] as const)
      expect(designLines({ ...e, details: { ...details, age } }, opts({ showAge: true, showDate: false })).info).toBe(`${words} Birthday`);
    const id = 'event-landscape-six';
    const look: DesignLook = { name: 'T', style: { ...DEFAULT_THEME_STYLE, textColor: '#112233', backgroundColor: '#FFEEDD' }, assetSizes: {}, art: (['background', 'overlay'] as const).map((role) => ({ group: 'landscape', layoutId: null, role, assetId: LOGO.assetId, placement: null })) };
    const make = (o: Partial<DesignOptions>) => composeDesign(formatForLayout(formats, id)!, id, look, opts(o), e, LOGO);
    const head = (l: ReturnType<typeof make>) => l.layers.find((x) => x.type === 'text') as TextLayer;
    expect(head(make({}))).toMatchObject({ color: '#112233', align: 'center', autoFit: true });
    expect(head(make({ textColor: 'accent', align: 'left', fontFamily: 'Bebas Neue' }))).toMatchObject({ color: e.branding.accentColor, align: 'left', fontFamily: 'Bebas Neue' });
    expect(make({ paperColor: '#ABCDEF', useBackground: false }).background).toBe('#ABCDEF');
    expect(make({ useBackground: false }).layers.filter((x) => x.type === 'image').map((x) => x.role)).toEqual(['overlay']);
    expect(make({ headline: 'none', showDate: false }).layers.some((x) => x.type === 'text')).toBe(false);
  });

  it('shrinks long names until they fit and never enlarges short ones', () => {
    const measure = (s: string, size: number) => s.length * size * 0.5;
    expect(fitFontSize('Ana', 40, 500, 60, measure)).toBe(40);
    const s = fitFontSize('Maria Cristina Alessandra & Juan Miguel Bartolome', 40, 500, 60, measure);
    expect(s).toBeLessThan(26);
    expect(s).toBeGreaterThan(15);
    expect(fitFontSize('Supercalifragilistic', 100, 200, 500, measure) * 10).toBeLessThanOrEqual(200);
  });
});

describe('designs of an event', () => {
  it('are offered only at their own event and stay out of the library and other events', () => {
    const { c, event, add } = setup();
    const lib = c.templates.list({ collectionId: 'all', status: 'all', search: '' }).length;
    const d = add('event-landscape-six');
    expect(d).toMatchObject({ photoSlots: 6, editedByHand: false, formatName: '4R photo (4×6 in)' });
    expect(c.templates.available({ mode: 'event', eventId: event.id }).map((t) => t.id)).toEqual([d.templateId]);
    expect(c.templates.available({ mode: 'tourist', eventId: null }).some((t) => t.id === d.templateId)).toBe(false);
    expect(c.templates.list({ collectionId: 'all', status: 'all', search: '' })).toHaveLength(lib);
    const other = c.events.create(eventInput(c, { name: 'Another event' }), actor);
    expect(c.templates.available({ mode: 'event', eventId: other.id }).some((t) => t.id === d.templateId)).toBe(false);
    expect(() => c.templates.setEventTemplates(other.id, [d.templateId], actor)).toThrow(/only be used in that event/);
    expect(() => add('event-landscape-six', {}, d.id, null, other.id)).toThrow(/not found/i);
    // Choosing library templates keeps the event's designs.
    expect(c.templates.setEventTemplates(event.id, [], actor)).toEqual([]);
    expect(c.templates.available({ mode: 'event', eventId: event.id })).toHaveLength(1);
  });

  it('can be changed, notice changes by hand, and be removed', () => {
    const { c, event, add } = setup();
    const d = add('event-strip-3');
    const e = add('event-portrait-four', { showMessage: true }, d.id);
    expect(e).toMatchObject({ id: d.id, templateId: d.templateId, layoutId: 'event-portrait-four', photoSlots: 4 });
    const t = c.templates.get(d.templateId);
    expect(t.versions).toHaveLength(2);
    c.templates.save(t.id, { meta: { name: t.name, description: '', collectionId: null, visibility: 'private' }, formatId: t.formatId, layout: { ...t.layout, background: '#000000' }, permissions: t.permissions, note: '', previewPng: null }, actor);
    expect(c.eventDesigns.get(d.id).editedByHand).toBe(true);
    expect(add('event-portrait-four', {}, d.id).editedByHand).toBe(false);
    expect(() => c.eventDesigns.save(event.id, null, { layoutId: 'event-strip-3', themeId: null, look: null, options: opts(), layout: t.layout, previewPng: PNG }, actor)).toThrow();
    expect(c.eventDesigns.list(event.id)).toHaveLength(1);
    c.events.setStatus(event.id, 'archived', actor);
    expect(() => c.eventDesigns.delete(d.id, actor)).toThrow(/Restore/);
    c.events.setStatus(event.id, 'draft', actor);
    expect(c.eventDesigns.delete(d.id, actor)).toEqual([]);
    expect(c.templates.available({ mode: 'event', eventId: event.id }).some((x) => x.id === d.templateId)).toBe(false);
  });

  it('keep their look when the theme is deleted', () => {
    const { c, event, formats } = setup();
    const theme = c.eventThemes.save(null, { name: 'Garden', categoryId: 'wedding', enabled: true, coverAssetId: null, style: DEFAULT_THEME_STYLE, art: [] }, actor);
    const look: DesignLook = { name: theme.name, style: theme.style, art: [], assetSizes: {} };
    const id = 'event-strip-3';
    const d = c.eventDesigns.save(event.id, null, { layoutId: id, themeId: theme.id, look, options: opts(), layout: composeDesign(formatForLayout(formats, id)!, id, look, opts(), event, null), previewPng: PNG }, actor);
    c.eventThemes.delete(theme.id, actor);
    expect(c.eventDesigns.get(d.id)).toMatchObject({ themeId: null, look: { name: 'Garden' } });
  });

  it('are copied with the event, with its details, templates, products and printers', () => {
    const { c, event, add } = setup();
    const d = add('event-landscape-four');
    const formatId = c.templates.get(d.templateId).formatId;
    const p = c.products.save(null, { name: 'DEMO 4R', description: '', kind: 'photo', formatId, priceCentavos: 10000, copies: 1 }, actor);
    c.products.setEventProducts(event.id, [p.id], actor);
    c.db.run("INSERT INTO printers (id, system_name, display_name, model, enabled, created_at, updated_at) VALUES ('pr1', 'x', 'x', 'canon-selphy-cp1500', 1, 'x', 'x')");
    c.repos.printing.setRoutes(event.id, [{ formatId, printerId: 'pr1' }]);
    const copy = c.events.duplicate(event.id, actor);
    expect(copy).toMatchObject({ status: 'draft', details });
    const [cd] = c.eventDesigns.list(copy.id);
    expect(cd).toMatchObject({ layoutId: d.layoutId, editedByHand: false });
    expect(cd!.templateId).not.toBe(d.templateId);
    expect(c.templates.available({ mode: 'event', eventId: copy.id }).map((t) => t.id)).toEqual([cd!.templateId]);
    expect(c.products.eventProductIds(copy.id)).toEqual([p.id]);
    expect(c.repos.printing.routes(copy.id)).toEqual([{ format_id: formatId, printer_id: 'pr1' }]);
    c.eventDesigns.delete(cd!.id, actor);
    expect(c.eventDesigns.list(event.id)).toHaveLength(1);
  });

  it('refuses an age or message that cannot be printed', () => {
    const { c } = setup();
    expect(() => c.events.create(eventInput(c, { name: 'Age zero', details: { ...details, age: 0 } }), actor)).toThrow();
    expect(() => c.events.create(eventInput(c, { name: 'Long', details: { ...details, message: 'x'.repeat(121) } }), actor)).toThrow();
  });
});
