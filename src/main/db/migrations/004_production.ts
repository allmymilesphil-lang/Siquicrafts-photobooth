import type { Migration } from './index';

/**
 * Phase 4a: products with prices, printers and their paper profiles, and print jobs linked to sessions.
 */
export const m004_production: Migration = {
  version: 4,
  name: 'production',
  up: `
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  format_id TEXT NOT NULL REFERENCES print_formats(id) ON DELETE RESTRICT,
  price_centavos INTEGER NOT NULL CHECK (price_centavos >= 0),
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 10),
  status TEXT NOT NULL CHECK (status IN ('active','inactive','archived')) DEFAULT 'inactive',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

-- Products an event offers. None = the event offers all active products.
CREATE TABLE event_products (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, product_id)
);

-- Printers known to this booth, by their operating-system name.
CREATE TABLE printers (
  id TEXT PRIMARY KEY,
  system_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'other',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- How a print size is printed on a printer: paper, borderless, how many per sheet.
-- confirmed_at is set only after staff confirm a real test print looked right.
CREATE TABLE print_profiles (
  id TEXT PRIMARY KEY,
  printer_id TEXT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
  format_id TEXT NOT NULL REFERENCES print_formats(id) ON DELETE CASCADE,
  paper_width_mm REAL NOT NULL,
  paper_height_mm REAL NOT NULL,
  per_sheet INTEGER NOT NULL DEFAULT 1 CHECK (per_sheet IN (1, 2)),
  fit TEXT NOT NULL CHECK (fit IN ('exact','scale','crop')) DEFAULT 'exact',
  borderless INTEGER NOT NULL DEFAULT 1,
  confirmed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (printer_id, format_id)
);

-- Which printer prints each print size, for Tourist Mode (scope 'tourist') or one event (scope = event id).
CREATE TABLE print_routes (
  scope TEXT NOT NULL,
  format_id TEXT NOT NULL REFERENCES print_formats(id) ON DELETE CASCADE,
  printer_id TEXT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
  PRIMARY KEY (scope, format_id)
);

ALTER TABLE sessions ADD COLUMN product_id TEXT REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN price_centavos INTEGER;

ALTER TABLE print_jobs ADD COLUMN printer_id TEXT REFERENCES printers(id) ON DELETE SET NULL;
ALTER TABLE print_jobs ADD COLUMN profile_id TEXT REFERENCES print_profiles(id) ON DELETE SET NULL;
ALTER TABLE print_jobs ADD COLUMN sheets INTEGER NOT NULL DEFAULT 1;
ALTER TABLE print_jobs ADD COLUMN reason TEXT NOT NULL DEFAULT 'session';
ALTER TABLE print_jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
-- At most one automatic (session) print job per session: prevents duplicate prints.
CREATE UNIQUE INDEX idx_print_jobs_session_auto ON print_jobs (session_id) WHERE reason = 'session';
`
};
