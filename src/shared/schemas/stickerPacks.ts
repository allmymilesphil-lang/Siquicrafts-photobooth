import { z } from 'zod';

/**
 * Sticker packs that SiquiCrafts uploads (its own artwork, or stickers bought with a commercial license).
 * Built-in island stickers live in src/shared/stickers.ts; these are extra packs stored on the booth.
 */
export const MAX_STICKER_PACKS = 30;
export const MAX_STICKERS_PER_PACK = 60;
/** Sticker images larger than this are refused: they are drawn at most ~600 px wide on a strip. */
export const MAX_STICKER_SIDE = 4000;
/** Prefix for an uploaded sticker in a customer's placed sticker list. */
export const CUSTOM_STICKER_PREFIX = 'custom:';
export const customStickerKey = (id: string) => `${CUSTOM_STICKER_PREFIX}${id}`;

export const stickerPackInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a pack name').max(40, 'Pack name is too long')
});
export type StickerPackInput = z.infer<typeof stickerPackInputSchema>;

export interface CustomSticker {
  id: string;
  packId: string;
  name: string;
  url: string;
  width: number;
  height: number;
}

export interface StickerPack {
  id: string;
  name: string;
  enabled: boolean;
  stickers: CustomSticker[];
  createdAt: string;
}

/** What the kiosk receives: enabled packs only, no admin data. */
export interface KioskStickerPack {
  id: string;
  name: string;
  stickers: { key: string; name: string; url: string; width: number; height: number }[];
}
