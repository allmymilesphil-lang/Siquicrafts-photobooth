import { z } from 'zod';
import { hexColorSchema } from './common';
import { BACKGROUND_PATTERNS, TEMPLATE_FONTS, type TemplateFont } from './template';

/**
 * A guest's own design, made from scratch in the customer app ("Create my own").
 * It keeps the photo slots of a published design and replaces all of its artwork with a background, photo frames
 * and text that the guest chooses. Only built-in colors, patterns and fonts: guests cannot upload pictures.
 */
export const OWN_BACKGROUNDS = ['solid', ...BACKGROUND_PATTERNS] as const;
export type OwnBackground = (typeof OWN_BACKGROUNDS)[number];
export const OWN_BACKGROUND_LABEL: Record<OwnBackground, string> = {
  solid: 'Plain',
  fade: 'Fade',
  dots: 'Dots',
  stripes: 'Stripes',
  checks: 'Gingham',
  waves: 'Waves'
};

export const OWN_PHOTO_SHAPES = ['square', 'rounded', 'oval'] as const;
export type OwnPhotoShape = (typeof OWN_PHOTO_SHAPES)[number];
export const OWN_PHOTO_SHAPE_LABEL: Record<OwnPhotoShape, string> = { square: 'Square', rounded: 'Rounded', oval: 'Oval' };

export const OWN_FONT_LABEL: Record<TemplateFont, string> = {
  'Plus Jakarta Sans Variable': 'Clean',
  'Fraunces Variable': 'Classic',
  'Dancing Script Variable': 'Script',
  'Bebas Neue': 'Bold'
};

/** The colors guests can pick from (island-inspired, chosen to print well). */
export const OWN_PALETTE = [
  '#FFFFFF',
  '#FFF8EC',
  '#F9D5C9',
  '#F2A541',
  '#E4572E',
  '#C2264B',
  '#7B2D8B',
  '#1D3557',
  '#0B7A75',
  '#03AE9E',
  '#9BD3C8',
  '#2B2B2B'
] as const;

export const MAX_OWN_TEXTS = 3;
export const MAX_OWN_TEXT_LENGTH = 40;

export const ownTextSchema = z.object({
  text: z.string().trim().min(1).max(MAX_OWN_TEXT_LENGTH),
  font: z.enum(TEMPLATE_FONTS),
  color: hexColorSchema,
  /** Center point and font size, in template pixels. */
  x: z.number().finite().min(-1000).max(20000),
  y: z.number().finite().min(-1000).max(20000),
  size: z.number().finite().min(8).max(2000),
  rotation: z.number().finite().min(-360).max(360).default(0)
});
export type OwnText = z.infer<typeof ownTextSchema>;

export const ownDesignSchema = z.object({
  background: z.enum(OWN_BACKGROUNDS),
  color: hexColorSchema,
  /** Second color for patterns and fades. */
  color2: hexColorSchema,
  photoShape: z.enum(OWN_PHOTO_SHAPES),
  /** Frame around each photo, or none. */
  frame: hexColorSchema.nullable(),
  texts: z.array(ownTextSchema).max(MAX_OWN_TEXTS)
});
export type OwnDesign = z.infer<typeof ownDesignSchema>;
