import { BACKGROUND_PATTERNS, type TemplateFont } from './templateConstants';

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

export interface OwnText {
  text: string;
  font: TemplateFont;
  color: string;
  /** Center point and font size, in template pixels. */
  x: number;
  y: number;
  size: number;
  rotation: number;
}
export interface OwnDesign {
  background: OwnBackground;
  color: string;
  color2: string;
  photoShape: OwnPhotoShape;
  frame: string | null;
  texts: OwnText[];
}
