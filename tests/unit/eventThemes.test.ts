import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS, runMigrations } from '../../src/main/db/migrations';
import { Db } from '../../src/main/db/sqlite';
import { EVENT_LAYOUTS } from '../../src/shared/eventLayouts';
import { DEFAULT_THEME_STYLE, themeArtFor, type ThemeInput } from '../../src/shared/schemas/eventTheme';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const dir = mkdtempSync(join(tmpdir(), 'sqc-themes-'));
let n = 0;
/** PNG header of a given size; color type 6 has transparency, 2 does not. */
function png(w: number, h: number, colorType = 6): string {
  const b = Buffer.alloc(60);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  b[25] = colorType;
  b.writeUInt32BE(++n, 40);
  const p = join(dir, `${n}.png`);
  writeFileSync(p, b);
  return p;
}
const theme = (over: Partial<ThemeInput> = {}): ThemeInput => ({ name: 'Garden Wedding', categoryId: 'wedding', enabled: true, coverAssetId: null, style: DEFAULT_THEME_STYLE, art: [], ...over });

describe('event categories', () => {
  it('starts with the 12 categories and lets staff add, rename and remove them', () => {
    const c = testContainer();
    setupOwner(c);
    expect(c.eventThemes.categories().map((x) => x.name)).toEqual([
      'Wedding', 'Debut', 'Birthday', 'Baptism / Christening', 'Baby Shower', 'Anniversary', 'Graduation', 'Family Reunion', 'Corporate Event', 'Fiesta', 'Christmas Party', 'Other Celebrations'
    ]);
    const added = c.eventThemes.saveCategory(null, { name: 'Pet Party' }, actor);
    expect(added.at(-2)!.name).toBe('Pet Party');
    expect(added.at(-1)!.name).toBe('Other Celebrations');
    const pet = added.at(-2)!.id;
    expect(() => c.eventThemes.saveCategory(null, { name: 'pet party' }, actor)).toThrow(/already exists/);
    const ev = c.events.create(eventInput(c, { eventType: pet }), actor);
    const t = c.eventThemes.save(null, theme({ categoryId: pet }), actor);
    c.eventThemes.saveCategory(pet, { name: 'Pets' }, actor);
    expect(c.eventThemes.categories().find((x) => x.id === pet)).toMatchObject({ name: 'Pets', eventCount: 1, themeCount: 1 });
    c.eventThemes.deleteCategory(pet, actor);
    expect(c.events.get(ev.id).eventType).toBe('other');
    expect(c.eventThemes.get(t.id).categoryId).toBe('other');
    expect(() => c.eventThemes.deleteCategory('other', actor)).toThrow(/cannot be removed/);
    expect(() => c.events.create(eventInput(c, { eventType: pet }), actor)).toThrow(/category/i);
  });

  it('keeps the category of events made before this version, including the old "Private event"', () => {
    const db = new Db(':memory:');
    for (const m of MIGRATIONS.filter((x) => x.version < 15)) db.exec(m.up);
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    for (const m of MIGRATIONS.filter((x) => x.version < 15)) db.run('INSERT INTO schema_migrations VALUES (?, ?, ?)', [m.version, m.name, 'x']);
    for (const t of ['private', 'festival', 'corporate']) {
      db.run(`INSERT INTO events (id, name, event_type, event_date, status, branding_json, session_config_json, qr_delivery_json, retention_json, created_at, updated_at) VALUES (?, ?, ?, '2026-12-01', 'draft', '{}', '{}', '{}', '{}', 'x', 'x')`, [t, t, t]);
    }
    expect(runMigrations(db).applied).toEqual([15, 16, 17, 18, 19, 20, 21]);
    const names = db.all<{ name: string }>('SELECT c.name FROM events e JOIN event_categories c ON c.id = e.event_type ORDER BY c.name').map((r) => r.name);
    expect(names).toEqual(['Corporate Event', 'Fiesta', 'Private event']);
  });
});

describe('event themes', () => {
  it('checks uploaded artwork for transparency and shape', () => {
    const c = testContainer();
    const imp = (file: string, role: 'background' | 'overlay' | 'decoration', group: 'landscape' | 'strip') => c.eventThemes.importArt(file, role, group, actor);
    expect(() => imp(png(1800, 1200, 2), 'overlay', 'landscape')).toThrow(/transparent/);
    expect(() => imp(png(600, 1800), 'overlay', 'landscape')).toThrow(/1800×1200/);
    expect(imp(png(1800, 1200), 'overlay', 'landscape').warning).toBeNull();
    expect(imp(png(1000, 1000, 2), 'background', 'landscape').warning).toMatch(/trimmed/);
    expect(imp(png(300, 900, 2), 'background', 'strip').warning).toMatch(/soft/);
    expect(() => imp(png(100, 100, 2), 'decoration', 'strip')).toThrow(/transparent/);
  });

  it('saves artwork per format or per layout, replaces it, and keeps the images when the theme is deleted', () => {
    const c = testContainer();
    const id = (role: 'background' | 'overlay') => c.eventThemes.importArt(png(1800, 1200), role, 'landscape', actor).asset.id;
    const [all, one, over] = [id('background'), id('background'), id('overlay')];
    const six = EVENT_LAYOUTS.find((l) => l.name === 'Six Memories')!.id;
    const art: ThemeInput['art'] = [
      { group: 'landscape', layoutId: null, role: 'background', assetId: all, placement: null },
      { group: 'landscape', layoutId: six, role: 'background', assetId: one, placement: null },
      { group: 'landscape', layoutId: null, role: 'overlay', assetId: over, placement: null }
    ];
    const t = c.eventThemes.save(null, theme({ art }), actor);
    expect(t.groups).toEqual(['landscape']);
    expect(t.assetSizes[all]).toEqual({ width: 1800, height: 1200 });
    expect(themeArtFor(t.art, 'landscape', six, 'background')!.assetId).toBe(one);
    expect(themeArtFor(t.art, 'landscape', 'event-landscape-single', 'background')!.assetId).toBe(all);
    expect(() => c.eventThemes.save(null, theme(), actor)).toThrow(/already exists/);
    expect(() => c.eventThemes.save(t.id, theme({ art: [...art, art[0]!] }), actor)).toThrow();
    expect(() => c.eventThemes.save(t.id, theme({ art: [{ ...art[0]!, group: 'strip', layoutId: six }] }), actor)).toThrow();
    expect(() => c.eventThemes.save(t.id, theme({ art: [{ ...art[0]!, role: 'overlay' }] }), actor)).toThrow(/missing/);
    const plain = c.eventThemes.save(t.id, theme({ name: 'Colors only' }), actor);
    expect(plain.groups).toEqual(['landscape', 'portrait', 'strip']);
    c.eventThemes.delete(t.id, actor);
    expect(c.eventThemes.list()).toHaveLength(0);
    expect(c.assets.exists(all)).toBe(true);
  });

  it('puts a theme on every layout without moving photos, words on top and decorations in proportion', async () => {
    const { applyTheme, placeDecoration } = await import('../../src/renderer/admin/themes/applyTheme');
    const { buildLayout, startersFor } = await import('../../src/renderer/admin/templates/starters');
    const c = testContainer();
    const a = '0b5c1f3e-6b8a-4c55-9d7e-2f1a3b4c5d6e';
    const art = (['landscape', 'portrait', 'strip'] as const).flatMap((group) =>
      (['background', 'overlay', 'decoration'] as const).map((role) => ({ group, layoutId: null, role, assetId: a, placement: null }))
    );
    let count = 0;
    for (const f of c.templates.listFormats()) for (const s of startersFor(f).filter((x) => x.eventGroup)) {
      count++;
      const plain = buildLayout(f, s);
      const l = applyTheme(plain, s.id, { style: { ...DEFAULT_THEME_STYLE, textColor: '#AA0000' }, art, assetSizes: { [a]: { width: 400, height: 200 } } });
      const photos = (x: typeof l) => x.layers.filter((y) => y.type === 'photo');
      expect(photos(l)).toEqual(photos(plain));
      expect(l.layers[0]).toMatchObject({ type: 'image', role: 'background', x: 0, y: 0, w: l.widthPx, h: l.heightPx });
      expect(l.layers.slice(-2).every((x) => x.type === 'text' && x.color === '#AA0000')).toBe(true);
      const d = l.layers.find((x) => x.type === 'image' && x.role === 'decoration')!;
      expect(d.w / d.h).toBeCloseTo(2, 1);
      expect(d.x + d.w).toBe(l.widthPx - l.safePx);
    }
    expect(count).toBe(19);
    expect(placeDecoration({ anchor: 'top', sizePct: 100 }, { width: 100, height: 100 }, 1800, 1200, 35)).toEqual({ x: 335, y: 35, w: 1130, h: 1130 });
  });
});
