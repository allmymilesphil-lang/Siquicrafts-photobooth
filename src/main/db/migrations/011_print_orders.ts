import type { Migration } from './index';

/**
 * Own-photo print orders from the customer app can be printed at the booth: a print job may carry the order it
 * prints and the downloaded strip file instead of a booth session.
 */
export const m011_print_orders: Migration = {
  version: 11,
  name: 'print_orders',
  up: `
ALTER TABLE print_jobs ADD COLUMN order_id TEXT;
ALTER TABLE print_jobs ADD COLUMN order_label TEXT;
ALTER TABLE print_jobs ADD COLUMN image_path TEXT;
CREATE INDEX idx_print_jobs_order ON print_jobs (order_id) WHERE order_id IS NOT NULL;
`
};
