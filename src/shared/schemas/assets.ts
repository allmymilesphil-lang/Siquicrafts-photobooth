export const ASSET_KINDS = [
  'event_welcome_artwork',
  'event_logo',
  'brand_logo',
  'template_background',
  'template_overlay',
  'template_logo',
  'template_decoration',
  'template_preview',
  'sticker',
  'event_theme_cover'
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Image types accepted for import in Phase 1. SVG is deferred until it can be sanitized safely. */
export const IMPORTABLE_IMAGE_TYPES = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg']
} as const;
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

export interface StoredAsset {
  id: string;
  kind: AssetKind;
  originalName: string;
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  url: string;
  createdAt: string;
}
