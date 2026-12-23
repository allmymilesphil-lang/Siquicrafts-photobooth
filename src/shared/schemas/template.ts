import { z } from 'zod';
import { hexColorSchema, idSchema, trimmed } from './common';
import { BACKGROUND_PATTERNS, TEMPLATE_FONTS } from './templateConstants';

export { BACKGROUND_PATTERNS, TEMPLATE_FONTS, type BackgroundPattern, type TemplateFont } from './templateConstants';

/**
 * Template layout format "sqc-template@1".
 *
 * The layout is stored separately from the artwork: image layers point at asset ids, never embed pixels.
 * Coordinates are in pixels of the finished print at the format's dpi, origin top-left of the trim box.
 * Bleed extends outside the trim box (negative coordinates / beyond width are allowed up to the bleed).
 * The same layout renders the on-screen preview and the high-resolution print file.
 */
export const LAYOUT_SCHEMA_ID = 'sqc-template@1';

const geometry = {
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().min(4),
  h: z.number().finite().min(4),
  rotation: z.number().finite().min(-360).max(360),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  /** Locked in the editor (prevents accidental moves). Customer permissions are separate. */
  locked: z.boolean()
};

export const PHOTO_MASKS = ['rect', 'rounded', 'circle'] as const;
export const FITS = ['cover', 'contain'] as const;

export const photoLayerSchema = z.object({
  ...geometry,
  type: z.literal('photo'),
  /** Which capture fills this slot: 1 = first photo taken. Two slots may share a capture (e.g. strips printed twice). */
  captureIndex: z.number().int().min(1).max(8),
  mask: z.enum(PHOTO_MASKS),
  cornerRadius: z.number().min(0).max(2000),
  fit: z.enum(FITS),
  /** Fill shown behind the photo (and in previews before capture). */
  placeholderColor: hexColorSchema
});

export const IMAGE_ROLES = ['background', 'overlay', 'logo', 'decoration'] as const;
export const imageLayerSchema = z.object({
  ...geometry,
  type: z.literal('image'),
  role: z.enum(IMAGE_ROLES),
  assetId: idSchema,
  fit: z.enum([...FITS, 'stretch'])
});

export const TEXT_BINDINGS = ['static', 'customerName', 'personalMessage', 'date', 'eventName'] as const;
export type TextBinding = (typeof TEXT_BINDINGS)[number];

export const textLayerSchema = z.object({
  ...geometry,
  type: z.literal('text'),
  binding: z.enum(TEXT_BINDINGS),
  /** Text for 'static', or the sample/default text for bound fields. */
  text: z.string().max(200),
  fontFamily: z.enum(TEMPLATE_FONTS),
  fontSize: z.number().min(6).max(2000),
  fontWeight: z.number().int().min(100).max(900),
  italic: z.boolean(),
  color: hexColorSchema,
  align: z.enum(['left', 'center', 'right']),
  letterSpacing: z.number().min(-50).max(200),
  /** Shrinks the text (never enlarges it) until all of it fits its box, for names of any length. */
  autoFit: z.boolean().optional(),
  /** Customers may recolor this text using the template's approved color presets. */
  usesCustomerColor: z.boolean()
});

export const shapeLayerSchema = z.object({
  ...geometry,
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse']),
  fill: hexColorSchema,
  cornerRadius: z.number().min(0).max(2000),
  usesCustomerColor: z.boolean()
});

export const layerSchema = z.discriminatedUnion('type', [photoLayerSchema, imageLayerSchema, textLayerSchema, shapeLayerSchema]);
export type Layer = z.infer<typeof layerSchema>;
export type PhotoLayer = z.infer<typeof photoLayerSchema>;
export type ImageLayer = z.infer<typeof imageLayerSchema>;
export type TextLayer = z.infer<typeof textLayerSchema>;
export type ShapeLayer = z.infer<typeof shapeLayerSchema>;

export const layoutSchema = z.object({
  schema: z.literal(LAYOUT_SCHEMA_ID),
  orientation: z.enum(['portrait', 'landscape']),
  /** Trim size in px (copied from the print format and orientation when the template was saved). */
  widthPx: z.number().int().min(50).max(20000),
  heightPx: z.number().int().min(50).max(20000),
  dpi: z.number().int().min(150).max(600),
  bleedPx: z.number().int().min(0).max(500),
  safePx: z.number().int().min(0).max(2000),
  background: hexColorSchema,
  /** Optional pattern drawn over the background color, in a second color. */
  backgroundPattern: z.object({ kind: z.enum(BACKGROUND_PATTERNS), color: hexColorSchema }).optional(),
  /** Bottom to top drawing order. */
  layers: z.array(layerSchema).max(60)
});
export type TemplateLayout = z.infer<typeof layoutSchema>;

/* ---------- Customer customization permissions (per template) ---------- */
/** Who is in the photo: chooses the pose ideas (families also get more time for the first photo) and which templates are suggested. */
export const PARTIES = ['classic', 'couple', 'barkada', 'family'] as const;
export type Party = (typeof PARTIES)[number];
export const PARTY_LABEL: Record<Party, string> = { classic: 'Classic', couple: 'Couple', barkada: 'Barkada', family: 'Family' };

export const PHOTO_FILTERS = ['original', 'bw', 'warm-vintage', 'tropical-warm', 'soft-film'] as const;
export type PhotoFilter = (typeof PHOTO_FILTERS)[number];
export const PHOTO_FILTER_LABEL: Record<PhotoFilter, string> = {
  original: 'Original',
  bw: 'Black and white',
  'warm-vintage': 'Warm vintage',
  'tropical-warm': 'Tropical warm',
  'soft-film': 'Soft film'
};

export const permissionsSchema = z
  .object({
    customerName: z.enum(['hidden', 'editable']),
    personalMessage: z.enum(['hidden', 'editable']),
    personalMessageMaxLength: z.number().int().min(5).max(120),
    date: z.enum(['always', 'optional', 'hidden']),
    colors: z.enum(['locked', 'presets']),
    colorPresets: z.array(hexColorSchema).max(8),
    filters: z.array(z.enum(PHOTO_FILTERS)).min(1),
    defaultFilter: z.enum(PHOTO_FILTERS)
  })
  .refine((p) => p.filters.includes(p.defaultFilter), { message: 'Default filter must be one of the allowed filters', path: ['defaultFilter'] })
  .refine((p) => p.colors === 'locked' || p.colorPresets.length > 0, { message: 'Add at least one color preset', path: ['colorPresets'] });
export type TemplatePermissions = z.infer<typeof permissionsSchema>;

export const DEFAULT_PERMISSIONS: TemplatePermissions = {
  customerName: 'hidden',
  personalMessage: 'hidden',
  personalMessageMaxLength: 40,
  date: 'always',
  colors: 'locked',
  colorPresets: [],
  filters: ['original', 'bw'],
  defaultFilter: 'original'
};

/* ---------- Collections and templates ---------- */
export const collectionInputSchema = z.object({
  name: trimmed(2, 60, 'Collection name'),
  description: z.string().trim().max(300).default(''),
  accentColor: hexColorSchema,
  sortOrder: z.number().int().min(0).max(9999)
});
export type CollectionInput = z.infer<typeof collectionInputSchema>;

export interface TemplateCollection extends CollectionInput {
  id: string;
  status: 'active' | 'archived';
  templateCount: number;
  createdAt: string;
  updatedAt: string;
}

export const TEMPLATE_STATUSES = ['draft', 'enabled', 'disabled', 'archived'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export const TEMPLATE_VISIBILITY = ['public', 'private'] as const;
export type TemplateVisibility = (typeof TEMPLATE_VISIBILITY)[number];

export const templateMetaSchema = z.object({
  name: trimmed(2, 80, 'Template name'),
  description: z.string().trim().max(300).default(''),
  collectionId: idSchema.nullable(),
  /** public: available to everyone (Tourist Mode, future app). private: only events it is assigned to. */
  visibility: z.enum(TEMPLATE_VISIBILITY)
});
export type TemplateMeta = z.infer<typeof templateMetaSchema>;

export const templateSaveSchema = z.object({
  meta: templateMetaSchema,
  formatId: idSchema,
  layout: layoutSchema,
  permissions: permissionsSchema,
  note: z.string().trim().max(200).default(''),
  /** PNG data URL of the rendered preview, made by the shared renderer. */
  previewPng: z.string().max(8_000_000).nullable()
});
export type TemplateSave = z.infer<typeof templateSaveSchema>;

export interface TemplateVersionInfo {
  id: string;
  version: number;
  note: string;
  createdAt: string;
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  collectionId: string | null;
  collectionName: string | null;
  formatId: string;
  formatName: string;
  formatEnabled: boolean;
  orientation: 'portrait' | 'landscape';
  visibility: TemplateVisibility;
  status: TemplateStatus;
  currentVersion: number;
  photoSlots: number;
  previewUrl: string | null;
  updatedAt: string;
  eventCount: number;
  /** Groups it is suggested to at the booth. Every group still sees every template. */
  parties: Party[];
}

export interface TemplateDetail extends TemplateSummary {
  versionId: string;
  layout: TemplateLayout;
  permissions: TemplatePermissions;
  versions: TemplateVersionInfo[];
  /** Asset id -> sqc-asset:// URL for every image used by the layout. */
  assetUrls: Record<string, string>;
}

export const templateListFilterSchema = z.object({
  collectionId: z.union([idSchema, z.literal('all'), z.literal('none')]).default('all'),
  status: z.enum([...TEMPLATE_STATUSES, 'all', 'current']).default('current'),
  search: z.string().trim().max(80).default('')
});
export type TemplateListFilter = z.infer<typeof templateListFilterSchema>;

/** Count distinct capture indexes = number of photos the template needs. */
export function photoSlotCount(layout: Pick<TemplateLayout, 'layers'>): number {
  return new Set(layout.layers.filter((l) => l.type === 'photo').map((l) => (l as PhotoLayer).captureIndex)).size;
}

/* ---------- Portable template file (.sqctemplate.json) ---------- */
export const TEMPLATE_FILE_SCHEMA_ID = 'sqc-template-file@1';
export const templateFileSchema = z.object({
  schema: z.literal(TEMPLATE_FILE_SCHEMA_ID),
  exportedAt: z.string(),
  template: z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().max(300).default(''),
    collectionName: z.string().max(60).nullable(),
    visibility: z.enum(TEMPLATE_VISIBILITY),
    format: z.object({ name: z.string().max(60), widthMm: z.number(), heightMm: z.number(), dpi: z.number().int() }),
    layout: layoutSchema,
    permissions: permissionsSchema
  }),
  /** Images referenced by the layout, keyed by asset id, as base64 PNG/JPEG. */
  assets: z.record(z.string(), z.object({ name: z.string().max(140), data: z.string() })),
  /** Optional library thumbnail (base64 PNG). */
  preview: z.string().optional()
});
export type TemplateFile = z.infer<typeof templateFileSchema>;
