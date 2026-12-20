import type { Migration } from './index';

/**
 * Fine-tuning for real printers: borderless printers place the page slightly differently, so each paper setup
 * can shift the printed page (mm) and enlarge it a little (%). Defaults change nothing.
 */
export const m006_print_adjust: Migration = {
  version: 6,
  name: 'print_adjust',
  up: `
ALTER TABLE print_profiles ADD COLUMN offset_x_mm REAL NOT NULL DEFAULT 0;
ALTER TABLE print_profiles ADD COLUMN offset_y_mm REAL NOT NULL DEFAULT 0;
ALTER TABLE print_profiles ADD COLUMN scale_pct REAL NOT NULL DEFAULT 100;
`
};
