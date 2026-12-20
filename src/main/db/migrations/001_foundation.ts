import type { Migration } from './index';

/**
 * Phase 1 foundation schema.
 *
 * Conventions (shared with the future cloud backend so rows can sync without remapping):
 *  - Primary keys are UUID v4 text, generated on the device that creates the row.
 *  - Timestamps are UTC ISO-8601 text.
 *  - JSON columns hold zod-validated documents (validated in services, never trusted raw).
 *  - `sync_state` marks rows that still need to reach the cloud: 'local' | 'pending' | 'synced'.
 *
 * Tables for templates, products, QR tokens and customers arrive in later migrations
 * (see docs/DATABASE.md), linked to these by id.
 */
export const m001_foundation: Migration = {
  version: 1,
  name: 'foundation',
  up: `
CREATE TABLE booth_identity (
  id TEXT PRIMARY KEY,
  singleton INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK (singleton = 1),
  created_at TEXT NOT NULL
);

CREATE TABLE app_settings (
  section TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE admin_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','operator')),
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE secrets (
  name TEXT PRIMARY KEY,
  value_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_assets_sha ON assets (sha256);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_date TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  organizer_name TEXT NOT NULL DEFAULT '',
  organizer_contact TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('draft','active','archived')),
  branding_json TEXT NOT NULL,
  session_config_json TEXT NOT NULL,
  qr_delivery_json TEXT NOT NULL,
  retention_json TEXT NOT NULL,
  schedule_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_events_status_date ON events (status, event_date);

-- Current operating mode of this booth (one row).
CREATE TABLE operating_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  mode TEXT NOT NULL CHECK (mode IN ('tourist','event')),
  active_event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  changed_at TEXT,
  changed_by TEXT,
  CHECK (mode = 'tourist' OR active_event_id IS NOT NULL)
);
INSERT INTO operating_state (singleton, mode) VALUES (1, 'tourist');

-- Photo sessions. Phase 1 creates the table so Overview and Sessions read real data;
-- capture (Phase 3) fills it. Template/package/customer columns are linked in later migrations.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  short_code TEXT NOT NULL UNIQUE,
  booth_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('tourist','event')),
  event_id TEXT REFERENCES events(id) ON DELETE RESTRICT,
  location_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('in_progress','completed','abandoned','failed')),
  session_config_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  print_status TEXT NOT NULL DEFAULT 'none',
  upload_status TEXT NOT NULL DEFAULT 'none',
  is_demo INTEGER NOT NULL DEFAULT 0,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_sessions_completed ON sessions (status, completed_at);
CREATE INDEX idx_sessions_event ON sessions (event_id, started_at);

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed','cancelled')),
  copies INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_print_jobs_created ON print_jobs (created_at);

-- Persistent outbox for cloud synchronization and photo uploads (Phase 4 worker).
CREATE TABLE sync_outbox (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('upsert','delete','upload')),
  status TEXT NOT NULL CHECK (status IN ('pending','in_flight','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- At most one open (pending or in-flight) item per entity and operation: duplicate prevention.
CREATE UNIQUE INDEX idx_outbox_open ON sync_outbox (entity_type, entity_id, operation)
  WHERE status IN ('pending','in_flight');
CREATE INDEX idx_outbox_status ON sync_outbox (status, next_attempt_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT
);
CREATE INDEX idx_audit_at ON audit_log (at);
`
};
