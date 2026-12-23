import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { formatPixels, mmToPx } from '../../src/shared/schemas/printFormat';
import { DEFAULT_PERMISSIONS, photoSlotCount, type TemplateLayout, type TemplateSave } from '../../src/shared/schemas/template';
import { NEW_EVENT_BOOTH } from '../../src/shared/schemas/event';
import { eventInput, testContainer } from './helpers';

const actor = { userId: null };
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function stripLayout(c: ReturnType<typeof testContainer>) {
  const f = c.templates.listFormats().find((x) => x.kind === 'strip')!;
  const layout: TemplateLayout = {
    schema: 'sqc-template@1',
    orientation: 'portrait',
    widthPx: f.widthPx,
    heightPx: f.heightPx,
    dpi: f.dpi,
    bleedPx: f.bleedPx,
    safePx: f.safePx,
    background: '#FFF9F0',
    layers: [1, 2, 3].map((n) => ({
      id: `p${n}`,
      name: `Photo ${n}`,
      type: 'photo' as const,
      x: 40,
      y: 40 + (n - 1) * 460,
      w: 520,
      h: 420,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      captureIndex: n,
      mask: 'rect' as const,
      cornerRadius: 0,
      fit: 'cover' as const,
      placeholderColor: '#E3F6F3'
    }))
  };
  return { f, layout };
}

function saveInput(c: ReturnType<typeof testContainer>, overrides: Partial<TemplateSave> = {}): TemplateSave {
  const { f, layout } = stripLayout(c);
  return {
    meta: { name: 'DEMO Sunset Strip', description: '', collectionId: c.templates.listCollections()[0]!.id, visibility: 'public' },
    formatId: f.id,
    layout,
    permissions: DEFAULT_PERMISSIONS,
    note: '',
    previewPng: `data:image/png;base64,${PNG_1x1}`,
    ...overrides
  };
}

describe('print formats', () => {
  it('seeds only the confirmed sizes, enabled, at 300 dpi', () => {
    const c = testContainer();
    const fs = c.templates.listFormats();
    // 2x6 strip and 4R, plus the Pocket Memories mini strip and card the owner added on 2026-12-23.
    expect(fs.map((f) => `${f.kind} ${f.widthMm}x${f.heightMm}`).sort()).toEqual(['photo 101.6x152.4', 'photo 48x72', 'strip 24x72', 'strip 50.8x152.4']);
    expect(fs.every((f) => f.enabled)).toBe(true);
    const strip = fs.find((f) => f.kind === 'strip' && f.widthMm > 50)!;
    expect([strip.widthPx, strip.heightPx]).toEqual([600, 1800]);
    expect(fs.find((f) => f.widthMm === 24)!.widthPx).toBe(283);
    const r4 = fs.find((f) => f.kind === 'photo' && f.widthMm > 100)!;
    expect([r4.widthPx, r4.heightPx]).toEqual([1200, 1800]);
    expect(mmToPx(3, 300)).toBe(35);
    expect(formatPixels({ widthMm: 50.8, heightMm: 152.4, dpi: 300, bleedMm: 0, safeMm: 3 }).safePx).toBe(35);
  });

  it('creates new sizes disabled until approved, and protects sizes in use', () => {
    const c = testContainer();
    const sq = c.templates.saveFormat(null, { name: 'Square 4×4', kind: 'square', widthMm: 101.6, heightMm: 101.6, dpi: 300, bleedMm: 0, safeMm: 3, notes: '' }, actor);
    expect(sq.enabled).toBe(false);
    expect(c.templates.setFormatEnabled(sq.id, true, actor).enabled).toBe(true);
    const t = c.templates.save(null, saveInput(c), actor);
    const strip = c.templates.listFormats().find((f) => f.id === t.formatId)!;
    expect(() => c.templates.saveFormat(strip.id, { ...strip, widthMm: 60 }, actor)).toThrow(/Templates use this print size/);
    expect(() => c.templates.saveFormat(null, { name: 'x', kind: 'custom', widthMm: 5, heightMm: 5, dpi: 300, bleedMm: 0, safeMm: 0 }, actor)).toThrow();
  });
});

describe('collections', () => {
  it('seeds the four Siquijor collections once and allows unlimited new ones', () => {
    const c = testContainer();
    expect(c.templates.listCollections().map((x) => x.name)).toEqual(['Paliton Beach', 'Salagdoong Beach', 'Cambugahay Falls', 'Mystic Siquijor']);
    c.templates.seed();
    expect(c.templates.listCollections()).toHaveLength(4);
    const n = c.templates.saveCollection(null, { name: 'Lazi Church', description: '', accentColor: '#00265C', sortOrder: 50 }, actor);
    expect(() => c.templates.saveCollection(null, { name: 'lazi church', description: '', accentColor: '#00265C', sortOrder: 1 }, actor)).toThrow(/already/);
    c.templates.setCollectionStatus(n.id, 'archived', actor);
    expect(c.templates.listCollections()).toHaveLength(4);
    expect(c.templates.listCollections(true)).toHaveLength(5);
  });
});

describe('templates', () => {
  it('creates version 1 with a preview, then saves immutable new versions', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    expect(t).toMatchObject({ status: 'draft', currentVersion: 1, photoSlots: 3, collectionName: 'Paliton Beach' });
    expect(t.previewUrl).toMatch(/^sqc-asset:\/\//);
    const v1 = t.versionId;
    const edited = saveInput(c);
    edited.layout.background = '#00265C';
    const t2 = c.templates.save(t.id, edited, actor);
    expect(t2.currentVersion).toBe(2);
    expect(c.templates.get(t.id, v1).layout.background).toBe('#FFF9F0');
    const restored = c.templates.restoreVersion(t.id, v1, actor);
    expect(restored.currentVersion).toBe(3);
    expect(restored.layout.background).toBe('#FFF9F0');
    expect(restored.versions.map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it('rejects a canvas that does not match its print size and missing images', () => {
    const c = testContainer();
    const bad = saveInput(c);
    bad.layout.widthPx = 999;
    expect(() => c.templates.save(null, bad, actor)).toThrow(/does not match/);
    const missing = saveInput(c);
    missing.layout.layers.push({
      id: 'img',
      name: 'Frame',
      type: 'image',
      role: 'overlay',
      assetId: randomUUID(),
      fit: 'stretch',
      x: 0,
      y: 0,
      w: 600,
      h: 1800,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false
    });
    expect(() => c.templates.save(null, missing, actor)).toThrow(/missing/);
  });

  it('guards enabling and controls customer availability', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    const priv = c.templates.save(null, saveInput(c, { meta: { ...saveInput(c).meta, name: 'DEMO Private', visibility: 'private' } }), actor);
    expect(c.templates.available({ mode: 'tourist', eventId: null })).toHaveLength(0);
    c.templates.setStatus(t.id, 'enabled', actor);
    c.templates.setStatus(priv.id, 'enabled', actor);
    expect(c.templates.available({ mode: 'tourist', eventId: null })[0]!.parties).toEqual([]);
    expect(c.templates.setParties(t.id, ['family', 'couple', 'couple'], actor).parties).toEqual(['couple', 'family']);
    expect(c.templates.duplicate(t.id, actor).parties).toEqual(['couple', 'family']);
    expect(c.templates.available({ mode: 'tourist', eventId: null }).map((x) => x.id)).toEqual([t.id]);

    const ev = c.events.create(eventInput(c), actor);
    expect(c.templates.available({ mode: 'event', eventId: ev.id })).toEqual([]);
    c.events.update(ev.id, eventInput(c, { booth: { ...NEW_EVENT_BOOTH, publicTemplates: true } }), actor);
    expect(c.templates.available({ mode: 'event', eventId: ev.id }).map((x) => x.id)).toEqual([t.id]);
    c.templates.setEventTemplates(ev.id, [priv.id], actor);
    expect(c.templates.available({ mode: 'event', eventId: ev.id }).map((x) => x.id)).toEqual([priv.id]);

    // Disabling the print size hides every template that uses it.
    c.templates.setFormatEnabled(t.formatId, false, actor);
    expect(c.templates.available({ mode: 'tourist', eventId: null })).toHaveLength(0);
    c.templates.setStatus(t.id, 'disabled', actor);
    expect(() => c.templates.setStatus(t.id, 'enabled', actor)).toThrow(/Approve the print size/);

    const empty = saveInput(c, { meta: { ...saveInput(c).meta, name: 'DEMO Empty' } });
    empty.layout.layers = [];
    c.templates.setFormatEnabled(t.formatId, true, actor);
    const e = c.templates.save(null, empty, actor);
    expect(() => c.templates.setStatus(e.id, 'enabled', actor)).toThrow(/photo placeholder/);
  });

  it('duplicates as a draft and blocks archived templates from events', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    const d = c.templates.duplicate(t.id, actor);
    expect(d).toMatchObject({ name: 'DEMO Sunset Strip (copy)', status: 'draft', currentVersion: 1 });
    c.templates.setStatus(d.id, 'archived', actor);
    const ev = c.events.create(eventInput(c), actor);
    expect(() => c.templates.setEventTemplates(ev.id, [d.id], actor)).toThrow(/archived/);
    expect(() => c.templates.save(d.id, saveInput(c), actor)).toThrow(/Restore/);
  });

  it('renames a template and refuses a name another template already uses', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    const other = c.templates.save(null, saveInput(c, { meta: { ...saveInput(c).meta, name: 'DEMO Other' } }), actor);
    expect(c.templates.rename(t.id, '  Paliton Sunset  ', actor).name).toBe('Paliton Sunset');
    expect(c.templates.get(t.id).currentVersion).toBe(1);
    expect(() => c.templates.rename(other.id, 'paliton sunset', actor)).toThrow(/already has this name/);
    expect(() => c.templates.rename(t.id, 'x', actor)).toThrow(/check the name/);
  });

  it('deletes a template everywhere but keeps it for past sessions', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    c.templates.setStatus(t.id, 'enabled', actor);
    const ev = c.events.create(eventInput(c), actor);
    c.templates.setEventTemplates(ev.id, [t.id], actor);
    const collId = t.collectionId!;
    const before = c.templates.listCollections().find((x) => x.id === collId)!.templateCount;

    c.templates.delete(t.id, actor);
    expect(c.templates.list({ collectionId: 'all', status: 'all', search: '' }).map((x) => x.id)).not.toContain(t.id);
    expect(c.templates.available({ mode: 'tourist', eventId: null })).toHaveLength(0);
    expect(c.templates.eventTemplateIds(ev.id)).toEqual([]);
    expect(c.templates.listCollections().find((x) => x.id === collId)!.templateCount).toBe(before - 1);
    // Past sessions still load the version they used.
    expect(c.templates.get(t.id, t.versionId).name).toBe(t.name);
    expect(() => c.templates.setStatus(t.id, 'enabled', actor)).toThrow(/not found/);
    expect(() => c.templates.delete(t.id, actor)).toThrow(/not found/);
    // Its name is free again.
    expect(c.templates.save(null, saveInput(c), actor).name).toBe(t.name);
  });

  it('deletes a collection and moves its templates to No collection', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    const r = c.templates.deleteCollection(t.collectionId!, actor);
    expect(r.movedTemplates).toBe(1);
    expect(c.templates.listCollections(true).map((x) => x.id)).not.toContain(t.collectionId);
    expect(c.templates.get(t.id).collectionId).toBeNull();
    expect(c.templates.list({ collectionId: 'none', status: 'current', search: '' }).map((x) => x.id)).toContain(t.id);
  });

  it('exports and re-imports a template file with its images', () => {
    const c = testContainer();
    const img = c.assets.importBuffer(Buffer.from(PNG_1x1, 'base64'), 'frame.png', 'template_overlay', actor);
    const input = saveInput(c);
    input.layout.layers.push({ id: 'frame', name: 'Frame', type: 'image', role: 'overlay', assetId: img.id, fit: 'stretch', x: 0, y: 0, w: 600, h: 1800, rotation: 0, opacity: 1, visible: true, locked: true });
    const t = c.templates.save(null, input, actor);
    const file = c.templates.exportFile(t.id);
    expect(file.fileName).toBe('DEMO-Sunset-Strip.sqctemplate.json');

    const other = testContainer();
    const imported = other.templates.importFile(file.json, actor);
    expect(imported.createdFormat).toBe(false);
    expect(imported.template).toMatchObject({ name: 'DEMO Sunset Strip', status: 'draft', collectionName: 'Paliton Beach', photoSlots: 3 });
    const frame = imported.template.layout.layers.find((l) => l.type === 'image');
    expect(frame && frame.type === 'image' && other.assets.exists(frame.assetId)).toBe(true);

    expect(() => other.templates.importFile('{"hello":1}', actor)).toThrow(/damaged/);
    const tampered = JSON.parse(file.json);
    tampered.assets[img.id].data = Buffer.from('<svg onload=alert(1)>').toString('base64');
    expect(() => testContainer().templates.importFile(JSON.stringify(tampered), actor)).toThrow(/PNG and JPEG/);
  });

  it('creates an unknown imported print size as disabled', () => {
    const c = testContainer();
    const t = c.templates.save(null, saveInput(c), actor);
    const file = JSON.parse(c.templates.exportFile(t.id).json);
    file.template.format = { name: 'Odd size', widthMm: 60, heightMm: 152.4, dpi: 300 };
    file.template.layout.widthPx = 709;
    const other = testContainer();
    const r = other.templates.importFile(JSON.stringify(file), actor);
    expect(r.createdFormat).toBe(true);
    expect(other.templates.listFormats().find((f) => f.id === r.template.formatId)?.enabled).toBe(false);
  });

  it('counts photo slots by distinct capture', () => {
    expect(photoSlotCount({ layers: [] })).toBe(0);
  });
});

describe('Pocket Memories starting layouts', () => {
  it('offers the app layouts on the Pocket Memories sizes only, with layers inside the canvas', async () => {
    const { startersFor, buildLayout } = await import('../../src/renderer/admin/templates/starters');
    const c = testContainer();
    const fs = c.templates.listFormats();
    const mini = fs.find((f) => f.widthMm === 24)!, card = fs.find((f) => f.widthMm === 48)!, strip = fs.find((f) => f.widthMm > 50 && f.kind === 'strip')!;
    expect(startersFor(mini).map((s) => s.id).slice(0, 5)).toEqual(['pocket-1', 'pocket-2', 'pocket-3', 'pocket-4', 'pocket-music']);
    expect(startersFor(card).map((s) => s.id).slice(0, 2)).toEqual(['pocket-album', 'pocket-mixtape']);
    expect(startersFor(strip).some((s) => s.id.startsWith('pocket-'))).toBe(false);
    for (const f of [mini, card]) for (const s of startersFor(f)) {
      const l = buildLayout(f, s);
      for (const layer of l.layers) { expect(layer.x).toBeGreaterThanOrEqual(0); expect(layer.y).toBeGreaterThanOrEqual(0); expect(layer.x + layer.w).toBeLessThanOrEqual(l.widthPx); expect(layer.y + layer.h).toBeLessThanOrEqual(l.heightPx); }
    }
    expect(buildLayout(mini, startersFor(mini)[2]!).layers.filter((l) => l.type === 'photo')).toHaveLength(3);
  });
});

describe('Event Photo Booth layouts', () => {
  it('has the 19 layouts with the right photo counts, inside the safe margin and never overlapping', async () => {
    const { startersFor, buildLayout } = await import('../../src/renderer/admin/templates/starters');
    const fs = testContainer().templates.listFormats();
    const r4 = fs.find((f) => f.widthMm === 101.6)!, strip = fs.find((f) => f.widthMm === 50.8)!, card = fs.find((f) => f.widthMm === 48)!;
    const events = (f: typeof r4) => startersFor(f).filter((s) => s.eventGroup);
    const counts = (f: typeof r4, group: string) => events(f).filter((s) => s.eventGroup === group).map((s) => photoSlotCount(buildLayout(f, s)));
    expect(counts(r4, '4R Landscape')).toEqual([1, 2, 3, 4, 3, 4, 6, 1]);
    expect(counts(r4, '4R Portrait')).toEqual([1, 2, 3, 4, 3, 4, 6]);
    expect(counts(strip, 'Classic Photo Strip')).toEqual([2, 3, 4, 3]);
    expect(events(card)).toHaveLength(0);
    expect(startersFor(r4)[0]!.eventGroup).toBeUndefined();
    const size = { '4R Landscape': [1800, 1200], '4R Portrait': [1200, 1800], 'Classic Photo Strip': [600, 1800] } as Record<string, number[]>;
    for (const [f, safeMm] of [[r4, 3], [strip, 3], [r4, 8], [strip, 6]] as const) {
      const format = { ...f, safeMm };
      for (const s of events(f)) {
        const l = buildLayout(format, s);
        expect([l.widthPx, l.heightPx]).toEqual(size[s.eventGroup!]);
        l.layers.forEach((a, i) => {
          expect(a.x, s.id).toBeGreaterThanOrEqual(l.safePx);
          expect(a.y, s.id).toBeGreaterThanOrEqual(l.safePx);
          expect(a.x + a.w, s.id).toBeLessThanOrEqual(l.widthPx - l.safePx);
          expect(a.y + a.h, s.id).toBeLessThanOrEqual(l.heightPx - l.safePx);
          for (const b of l.layers.slice(i + 1)) {
            const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
            expect(overlap, `${s.id}: ${a.name} / ${b.name}`).toBe(false);
          }
        });
      }
    }
  });
});
