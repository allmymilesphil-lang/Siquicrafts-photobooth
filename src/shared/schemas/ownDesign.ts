import { z } from 'zod';
import { hexColorSchema } from './common';
import { TEMPLATE_FONTS } from './templateConstants';
import { MAX_OWN_TEXT_LENGTH, MAX_OWN_TEXTS, OWN_BACKGROUNDS, OWN_PHOTO_SHAPES, type OwnDesign, type OwnText } from './ownDesignOptions';

export * from './ownDesignOptions';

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

// The plain types above must match what the validators produce.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _check: [Same<z.infer<typeof ownTextSchema>, OwnText>, Same<z.infer<typeof ownDesignSchema>, OwnDesign>] = [true, true];
void _check;
