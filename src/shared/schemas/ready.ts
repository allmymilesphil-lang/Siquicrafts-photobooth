import { z } from 'zod';
import { idSchema } from './common';

/** 'info' = nothing to fix, or something the booth cannot check by itself. */
export type ReadyState = 'ok' | 'attention' | 'problem' | 'info';

export interface ReadyItem {
  id: 'designs' | 'products' | 'printer' | 'jobs' | 'screen' | 'power' | 'storage' | 'backup' | 'internet' | 'uploads';
  label: string;
  state: ReadyState;
  detail: string;
  /** Admin page where it can be fixed. */
  link: string | null;
}

/** Paper is never read from the printer: staff enter what they loaded and the booth subtracts the sheets it sent. */
export interface PaperCount {
  printerId: string;
  printerName: string;
  loaded: number | null;
  enteredAt: string | null;
  sentSince: number;
}

export interface ReadyCheck {
  checkedAt: string;
  items: ReadyItem[];
  paper: PaperCount[];
}

export const setPaperSchema = z.object({ printerId: idSchema, sheets: z.number().int().min(0).max(1000) });
