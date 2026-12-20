import { z } from 'zod';
import { trimmed } from './common';

/**
 * A physical print size the business can actually produce. Only formats that are `enabled`
 * (approved by the administrator) can be used by enabled templates or offered to customers.
 */
export const PRINT_FORMAT_KINDS = ['strip', 'photo', 'square', 'postcard', 'badge', 'magnet', 'custom'] as const;
export type PrintFormatKind = (typeof PRINT_FORMAT_KINDS)[number];

export const MM_PER_INCH = 25.4;

export const printFormatInputSchema = z
  .object({
    name: trimmed(2, 60, 'Name'),
    kind: z.enum(PRINT_FORMAT_KINDS),
    /** Finished (trimmed) size in millimetres, portrait orientation (width <= height is not required). */
    widthMm: z.number().min(10, 'At least 10 mm').max(1000, 'At most 1000 mm'),
    heightMm: z.number().min(10, 'At least 10 mm').max(1000, 'At most 1000 mm'),
    dpi: z.number().int().min(150, 'At least 150 dpi').max(600, 'At most 600 dpi'),
    bleedMm: z.number().min(0).max(10),
    safeMm: z.number().min(0).max(20),
    notes: z.string().trim().max(300).default('')
  })
  .refine((f) => f.safeMm * 2 < Math.min(f.widthMm, f.heightMm), { message: 'Safe margin is too large for this size', path: ['safeMm'] });
export type PrintFormatInput = z.infer<typeof printFormatInputSchema>;

export interface PrintFormat extends PrintFormatInput {
  id: string;
  enabled: boolean;
  /** Pixel size of the finished area at the format's dpi. */
  widthPx: number;
  heightPx: number;
  bleedPx: number;
  safePx: number;
  templateCount: number;
  createdAt: string;
  updatedAt: string;
}

export const mmToPx = (mm: number, dpi: number) => Math.round((mm / MM_PER_INCH) * dpi);
export const pxToMm = (px: number, dpi: number) => (px / dpi) * MM_PER_INCH;

export function formatPixels(f: Pick<PrintFormatInput, 'widthMm' | 'heightMm' | 'dpi' | 'bleedMm' | 'safeMm'>) {
  return {
    widthPx: mmToPx(f.widthMm, f.dpi),
    heightPx: mmToPx(f.heightMm, f.dpi),
    bleedPx: mmToPx(f.bleedMm, f.dpi),
    safePx: mmToPx(f.safeMm, f.dpi)
  };
}
