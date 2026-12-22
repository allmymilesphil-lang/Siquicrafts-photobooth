import { z } from 'zod';
import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS, type EventLayoutGroup } from '../eventLayouts';
import { hexColorSchema, idSchema, trimmed } from './common';
import { TEMPLATE_FONTS } from './templateConstants';

/* ---------- Categories ---------- */
/** Built-in categories have short ids ('wedding'); added ones have a UUID. */
export const categoryIdSchema = z.string().regex(/^[a-z0-9-]{2,40}$/, 'Choose a category');
/** Always exists: events and themes of a removed category move here. It can be renamed, not removed. */
export const FALLBACK_CATEGORY_ID = 'other';
export const categoryInputSchema = z.object({ name: trimmed(2, 40, 'Category name') });

export interface EventCategory {
  id: string;
  name: string;
  eventCount: number;
  themeCount: number;
}

/* ---------- Themes ---------- */
export const THEME_ART_ROLES = ['background', 'overlay', 'decoration'] as const;
export type ThemeArtRole = (typeof THEME_ART_ROLES)[number];
export const THEME_ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const;
export type ThemeAnchor = (typeof THEME_ANCHORS)[number];

const layoutGroupSchema = z.enum(Object.keys(EVENT_LAYOUT_GROUPS) as [EventLayoutGroup, ...EventLayoutGroup[]]);
/** Where a decoration sits inside the safe margin, and its width as a share of the print's width. */
export const placementSchema = z.object({ anchor: z.enum(THEME_ANCHORS), sizePct: z.number().int().min(5).max(100) });
export type ThemePlacement = z.infer<typeof placementSchema>;
export const DEFAULT_PLACEMENT: ThemePlacement = { anchor: 'bottom-right', sizePct: 20 };

export const themeArtSchema = z
  .object({
    group: layoutGroupSchema,
    /** null = every layout of the format; otherwise this artwork is used only with that layout. */
    layoutId: z.string().max(60).nullable(),
    role: z.enum(THEME_ART_ROLES),
    assetId: idSchema,
    placement: placementSchema.nullable()
  })
  .refine((a) => a.layoutId === null || EVENT_LAYOUTS.some((l) => l.id === a.layoutId && l.group === a.group), { message: 'This layout does not belong to that print format', path: ['layoutId'] });
export type ThemeArt = z.infer<typeof themeArtSchema>;

export const themeStyleSchema = z.object({ backgroundColor: hexColorSchema, textColor: hexColorSchema, fontFamily: z.enum(TEMPLATE_FONTS) });
export type ThemeStyle = z.infer<typeof themeStyleSchema>;

export const artKey = (a: Pick<ThemeArt, 'group' | 'layoutId' | 'role'>) => `${a.group}|${a.layoutId ?? ''}|${a.role}`;

export const themeInputSchema = z.object({
  name: trimmed(2, 60, 'Theme name'),
  categoryId: categoryIdSchema,
  enabled: z.boolean(),
  coverAssetId: idSchema.nullable(),
  style: themeStyleSchema,
  art: z
    .array(themeArtSchema)
    .max(EVENT_LAYOUTS.length * 3 + 9)
    .refine((a) => new Set(a.map(artKey)).size === a.length, 'Only one image of each kind per layout')
});
export type ThemeInput = z.infer<typeof themeInputSchema>;

export interface EventTheme extends ThemeInput {
  id: string;
  /** Print formats this theme can be used with. */
  groups: EventLayoutGroup[];
  coverUrl: string | null;
  /** Asset id -> sqc-asset:// URL for all of its artwork. */
  assetUrls: Record<string, string>;
  /** Pixel size of each artwork image, used to place decorations in proportion. */
  assetSizes: Record<string, { width: number; height: number }>;
  updatedAt: string;
}

export const DEFAULT_THEME_STYLE: ThemeStyle = { backgroundColor: '#FFFFFF', textColor: '#00265C', fontFamily: 'Fraunces Variable' };

/** Formats with their own artwork; a theme of colors only works with every format. */
export function themeGroups(art: Pick<ThemeArt, 'group'>[]): EventLayoutGroup[] {
  const all = Object.keys(EVENT_LAYOUT_GROUPS) as EventLayoutGroup[];
  const used = all.filter((g) => art.some((a) => a.group === g));
  return used.length ? used : all;
}

/** The artwork a theme uses for one layout: the layout's own image when there is one, otherwise the format's. */
export function themeArtFor(art: ThemeArt[], group: EventLayoutGroup, layoutId: string, role: ThemeArtRole): ThemeArt | undefined {
  const of = art.filter((a) => a.group === group && a.role === role);
  return of.find((a) => a.layoutId === layoutId) ?? of.find((a) => a.layoutId === null);
}

export const importThemeArtSchema = z.object({ role: z.enum([...THEME_ART_ROLES, 'cover']), group: layoutGroupSchema.nullable() });
