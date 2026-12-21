import { z } from 'zod';
import type { PrintJobStatus } from './printing';

/** Own-photo print orders customers place in the SiquiCrafts app, printed at the booth. */
export const PRINT_ORDER_STATUSES = ['received', 'printing', 'ready'] as const;
export type PrintOrderStatus = (typeof PRINT_ORDER_STATUSES)[number];

export interface PrintOrder {
  id: string;
  /** SQP-0001 style, as in SiquiCrafts Studio. */
  label: string;
  productName: string;
  /** Sheets ordered; each sheet holds two copies of the customer's strip. */
  sheets: number;
  status: PrintOrderStatus;
  customerName: string | null;
  totalPhp: number | null;
  paidPhp: number;
  createdAt: string;
  hasStrip: boolean;
  /** Latest print job for this order on this booth, if any. */
  lastJob: { status: PrintJobStatus; error: string | null; updatedAt: string } | null;
}

export interface PrintOrdersInfo {
  state: 'ok' | 'not_connected' | 'offline' | 'error';
  message: string | null;
  orders: PrintOrder[];
  /** Printer chosen for 2×6 strips in Tourist Mode, or null when none is set up. */
  printerName: string | null;
}

export const printOrderIdSchema = z.object({ id: z.string().uuid() });
export const printOrderStatusSchema = z.object({ id: z.string().uuid(), status: z.enum(['printing', 'ready']) });

export const orderLabel = (n: number) => `SQP-${String(n).padStart(4, '0')}`;
