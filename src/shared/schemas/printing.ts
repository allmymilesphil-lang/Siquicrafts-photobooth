import { z } from 'zod';
import { idSchema } from './common';

export const PRINTER_MODELS = ['epson-l8050', 'canon-selphy-cp1500', 'other'] as const;
export type PrinterModel = (typeof PRINTER_MODELS)[number];
export const PRINTER_MODEL_LABEL: Record<PrinterModel, string> = {
  'epson-l8050': 'Epson EcoTank L8050',
  'canon-selphy-cp1500': 'Canon SELPHY CP1500',
  other: 'Other printer'
};

/** A printer the operating system reports right now. */
export interface SystemPrinter {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  /** Operating-system status text when available (e.g. idle, stopped). */
  status: string;
}

export const PROFILE_FITS = ['exact', 'scale', 'crop'] as const;
export type ProfileFit = (typeof PROFILE_FITS)[number];

export const profileInputSchema = z.object({
  printerId: idSchema,
  formatId: idSchema,
  paperWidthMm: z.number().min(20).max(330),
  paperHeightMm: z.number().min(20).max(500),
  perSheet: z.union([z.literal(1), z.literal(2)]),
  fit: z.enum(PROFILE_FITS),
  borderless: z.boolean(),
  /** Fine-tuning after a test print: move the page right/down (mm, negative = left/up) and enlarge it (%). */
  offsetXMm: z.number().min(-10).max(10).default(0),
  offsetYMm: z.number().min(-10).max(10).default(0),
  scalePct: z.number().min(90).max(110).default(100)
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

export interface PrintProfile extends ProfileInput {
  id: string;
  formatName: string;
  /** Set when staff confirmed a real test print looked right. */
  confirmedAt: string | null;
}

export interface Printer {
  id: string;
  systemName: string;
  displayName: string;
  model: PrinterModel;
  enabled: boolean;
  /** Whether the operating system currently lists this printer. */
  connected: boolean;
  profiles: PrintProfile[];
}

export const PRINT_JOB_STATUSES = ['pending', 'processing', 'completed', 'failed', 'cancelled'] as const;
export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

export interface PrintJob {
  id: string;
  sessionId: string | null;
  shortCode: string | null;
  status: PrintJobStatus;
  reason: 'session' | 'reprint' | 'test' | 'order';
  /** Customer-app print order this job prints (order number shown in shortCode). */
  orderId?: string | null;
  copies: number;
  sheets: number;
  printerName: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

/** Which printer prints each print size, for Tourist Mode or one event. */
export const routesInputSchema = z.object({
  scope: z.union([z.literal('tourist'), idSchema]),
  routes: z.array(z.object({ formatId: idSchema, printerId: idSchema.nullable() })).max(50)
});
export interface PrintRoute {
  formatId: string;
  formatName: string;
  printerId: string | null;
}

/** What the main process needs to send one job to the operating system. */
export interface SheetSpec {
  printerSystemName: string;
  paperWidthMm: number;
  paperHeightMm: number;
  perSheet: 1 | 2;
  fit: ProfileFit;
  /** Size of one print on paper (the template's print size). */
  itemWidthMm: number;
  itemHeightMm: number;
  copies: number;
  imagePath: string;
  /** Test sheets draw an outline of the print area instead of a photo. */
  test?: boolean;
  /** Fine-tuning from the paper setup (defaults 0, 0, 100). */
  offsetXMm?: number;
  offsetYMm?: number;
  scalePct?: number;
}
