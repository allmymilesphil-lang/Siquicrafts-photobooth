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

export type PerSheet = 1 | 2 | 4 | 8;
/** Columns and rows of prints on a sheet. */
export const sheetGrid = (n: number) => (n === 8 ? { cols: 4, rows: 2 } : n === 4 ? { cols: 2, rows: 2 } : { cols: n === 2 ? 2 : 1, rows: 1 });

export const PROFILE_FITS = ['exact', 'scale', 'crop'] as const;
export type ProfileFit = (typeof PROFILE_FITS)[number];

export const profileInputSchema = z.object({
  printerId: idSchema,
  formatId: idSchema,
  paperWidthMm: z.number().min(20).max(330),
  paperHeightMm: z.number().min(20).max(500),
  /** 1, 2 side by side, or a grid of small pieces: 4 (2 x 2) or 8 (4 across, 2 down). */
  perSheet: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]),
  fit: z.enum(PROFILE_FITS),
  borderless: z.boolean(),
  /** Fine-tuning after a test print: move the page right/down (mm, negative = left/up) and enlarge it (%). */
  offsetXMm: z.number().min(-10).max(10).default(0),
  offsetYMm: z.number().min(-10).max(10).default(0),
  scalePct: z.number().min(90).max(110).default(100),
  /** Thin dashed lines to cut along: between prints that share a sheet, or around a print smaller than the paper. */
  cutGuides: z.boolean().default(false)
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
  perSheet: PerSheet;
  fit: ProfileFit;
  /** Size of one print on paper (the template's print size). */
  itemWidthMm: number;
  itemHeightMm: number;
  copies: number;
  imagePath: string;
  /** The design is on its side compared with its print size (e.g. 4R landscape): turn it 90° to match the paper. */
  rotate?: boolean;
  /** Test sheets draw an outline of the print area instead of a photo. */
  test?: boolean;
  /** Fine-tuning from the paper setup (defaults 0, 0, 100). */
  offsetXMm?: number;
  offsetYMm?: number;
  scalePct?: number;
  cutGuides?: boolean;
}

/** How a design lands on the paper of the printer an event uses for it. */
export interface SheetPreview {
  html: string;
  printerName: string;
  paperWidthMm: number;
  paperHeightMm: number;
  perSheet: PerSheet;
  fit: ProfileFit;
  borderless: boolean;
  cutGuides: boolean;
  confirmed: boolean;
  connected: boolean;
}
