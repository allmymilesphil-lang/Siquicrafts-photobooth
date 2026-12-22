import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { EVENT_LAYOUT_GROUPS, type EventLayoutGroup } from '@shared/eventLayouts';
import { MAX_IMPORT_BYTES, type AssetKind, type StoredAsset } from '@shared/schemas/assets';
import {
  categoryInputSchema,
  FALLBACK_CATEGORY_ID,
  themeGroups,
  themeInputSchema,
  type EventCategory,
  type EventTheme,
  type ThemeArt,
  type ThemeArtRole
} from '@shared/schemas/eventTheme';
import { AppError } from '@shared/util/result';
import type { ThemeArtRow, ThemeRow } from '../db/repositories/eventThemesRepo';
import { assetUrl, sniffImage, type AssetService } from './assetService';
import type { Actor, Repos } from './context';
import { zodFields } from './settingsService';

const ART_KIND: Record<ThemeArtRole | 'cover', AssetKind> = {
  background: 'template_background',
  overlay: 'template_overlay',
  decoration: 'template_decoration',
  cover: 'event_theme_cover'
};

/** True when a PNG can have see-through parts (alpha channel, or a transparency chunk before the pixels). */
export function pngHasTransparency(buf: Buffer): boolean {
  const info = sniffImage(buf);
  if (info?.mime !== 'image/png') return false;
  if (buf[25] === 4 || buf[25] === 6) return true;
  const pixels = buf.indexOf('IDAT');
  const trns = buf.indexOf('tRNS');
  return trns > 0 && (pixels < 0 || trns < pixels);
}

/**
 * Event categories and event themes. Booth only: nothing here is sent to the customer app. A theme is artwork that
 * SiquiCrafts uploads plus colors and a font; it never contains photo spots, so it works with any event layout.
 */
export class EventThemeService {
  constructor(private repos: Repos, private assets: AssetService) {}

  /* ---------------- Categories ---------------- */
  categories(): EventCategory[] {
    return this.repos.eventThemes.categories().map((c) => ({ id: c.id, name: c.name, eventCount: Number(c.event_count), themeCount: Number(c.theme_count) }));
  }

  saveCategory(id: string | null, input: unknown, actor: Actor): EventCategory[] {
    const parsed = categoryInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the category name', zodFields(parsed.error.issues));
    const { name } = parsed.data;
    if (id && !this.repos.eventThemes.categoryExists(id)) throw new AppError('NOT_FOUND', 'Category not found');
    if (this.repos.eventThemes.categoryNameTaken(name, id)) throw new AppError('CONFLICT', 'A category with this name already exists', { name: 'Already used' });
    const at = new Date().toISOString();
    const cid = id ?? randomUUID();
    this.repos.db.transaction(() => {
      if (id) this.repos.eventThemes.renameCategory(id, name, at);
      else this.repos.eventThemes.insertCategory(cid, name, at);
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'event_categories.rename' : 'event_categories.create', entityType: 'event_category', entityId: cid, details: { name } });
    });
    return this.categories();
  }

  /** Its events and themes are kept and move to "Other Celebrations". */
  deleteCategory(id: string, actor: Actor): EventCategory[] {
    if (id === FALLBACK_CATEGORY_ID) throw new AppError('CONFLICT', 'This category cannot be removed: events and themes of removed categories move here. You can rename it.');
    const c = this.categories().find((x) => x.id === id);
    if (!c) throw new AppError('NOT_FOUND', 'Category not found');
    this.repos.db.transaction(() => {
      this.repos.eventThemes.deleteCategory(id, FALLBACK_CATEGORY_ID, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'event_categories.delete', entityType: 'event_category', entityId: id, details: { name: c.name, events: c.eventCount, themes: c.themeCount } });
    });
    return this.categories();
  }

  /* ---------------- Themes ---------------- */
  list(): EventTheme[] {
    const art = this.repos.eventThemes.art();
    return this.repos.eventThemes.themes().map((t) => toTheme(t, art.filter((a) => a.theme_id === t.id)));
  }

  get(id: string): EventTheme {
    const t = this.repos.eventThemes.theme(id);
    if (!t) throw new AppError('NOT_FOUND', 'Theme not found');
    return toTheme(t, this.repos.eventThemes.art(id));
  }

  save(id: string | null, input: unknown, actor: Actor): EventTheme {
    const parsed = themeInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the theme', zodFields(parsed.error.issues));
    const v = parsed.data;
    if (id && !this.repos.eventThemes.theme(id)) throw new AppError('NOT_FOUND', 'Theme not found');
    if (this.repos.eventThemes.themeNameTaken(v.name, id)) throw new AppError('CONFLICT', 'A theme with this name already exists', { name: 'Already used' });
    if (!this.repos.eventThemes.categoryExists(v.categoryId)) throw new AppError('VALIDATION', 'Choose a category', { categoryId: 'Choose a category' });
    const uses = (assetId: string, kind: AssetKind) => {
      if (this.repos.assets.get(assetId)?.kind !== kind) throw new AppError('VALIDATION', 'An uploaded image is missing. Upload it again.');
    };
    if (v.coverAssetId) uses(v.coverAssetId, ART_KIND.cover);
    for (const a of v.art) uses(a.assetId, ART_KIND[a.role]);
    const tid = id ?? randomUUID();
    this.repos.db.transaction(() => {
      this.repos.eventThemes.saveTheme(
        { id: tid, name: v.name, category_id: v.categoryId, enabled: v.enabled ? 1 : 0, cover_asset_id: v.coverAssetId, style_json: JSON.stringify(v.style) },
        v.art.map((a) => ({ layout_group: a.group, layout_id: a.layoutId ?? '', role: a.role, asset_id: a.assetId, placement_json: a.placement ? JSON.stringify(a.placement) : null })),
        new Date().toISOString()
      );
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'event_themes.update' : 'event_themes.create', entityType: 'event_theme', entityId: tid });
    });
    return this.get(tid);
  }

  /** Designs already made with the theme keep their artwork: they point at the images, not at the theme. */
  delete(id: string, actor: Actor): void {
    const t = this.get(id);
    this.repos.db.transaction(() => {
      this.repos.eventThemes.deleteTheme(id);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'event_themes.delete', entityType: 'event_theme', entityId: id, details: { name: t.name } });
    });
  }

  /** Checks and stores one picked image. Nothing changes in a theme until it is saved. */
  importArt(file: string, role: ThemeArtRole | 'cover', group: EventLayoutGroup | null, actor: Actor): { asset: StoredAsset; warning: string | null } {
    if (statSync(file).size > MAX_IMPORT_BYTES) throw new AppError('VALIDATION', 'Image is larger than 25 MB');
    const buf = readFileSync(file);
    const info = sniffImage(buf);
    if (!info || !info.width || !info.height) throw new AppError('VALIDATION', 'Only PNG and JPEG images can be imported');
    let warning: string | null = null;
    if (role === 'overlay' || role === 'decoration') {
      if (!pngHasTransparency(buf)) throw new AppError('VALIDATION', `${role === 'overlay' ? 'An overlay' : 'A decoration'} must be a PNG with a transparent background, or it would cover the photos.`);
    }
    if (group && (role === 'background' || role === 'overlay')) {
      const { canvas: [W, H], label } = EVENT_LAYOUT_GROUPS[group];
      const sameShape = Math.abs(info.width / info.height / (W / H) - 1) < 0.01;
      if (!sameShape && role === 'overlay') throw new AppError('VALIDATION', `This overlay is ${info.width}×${info.height} px. For ${label} it needs the shape of ${W}×${H} px, so its frame lines up with the photos.`);
      if (!sameShape) warning = `This background is ${info.width}×${info.height} px. ${label} is ${W}×${H} px, so its edges will be trimmed to fit (never stretched).`;
      else if (info.width < W) warning = `This image is ${info.width}×${info.height} px, smaller than the ${W}×${H} px print, so it may look soft.`;
    }
    return { asset: this.assets.importFile(file, ART_KIND[role], actor), warning };
  }
}

function toTheme(t: ThemeRow, rows: ThemeArtRow[]): EventTheme {
  const art: ThemeArt[] = rows.map((a) => ({
    group: a.layout_group as EventLayoutGroup,
    layoutId: a.layout_id || null,
    role: a.role as ThemeArtRole,
    assetId: a.asset_id,
    placement: a.placement_json ? JSON.parse(a.placement_json) : null
  }));
  return {
    id: t.id,
    name: t.name,
    categoryId: t.category_id,
    enabled: !!Number(t.enabled),
    coverAssetId: t.cover_asset_id,
    style: JSON.parse(t.style_json),
    art,
    groups: themeGroups(art),
    coverUrl: t.cover_asset_id ? assetUrl(t.cover_asset_id) : null,
    assetUrls: Object.fromEntries(art.map((a) => [a.assetId, assetUrl(a.assetId)])),
    assetSizes: Object.fromEntries(rows.map((a) => [a.asset_id, { width: Number(a.width ?? 1), height: Number(a.height ?? 1) }])),
    updatedAt: t.updated_at
  };
}
