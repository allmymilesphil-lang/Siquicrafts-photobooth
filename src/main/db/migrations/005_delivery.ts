import type { Migration } from './index';

/**
 * Phase 4b: QR photo delivery. `deliveries` is both the record of each session's download link and the upload
 * queue. `cloud_link` holds this booth's connection to the SiquiCrafts cloud; the booth key is stored encrypted
 * by the operating system (never in plain text).
 */
export const m005_delivery: Migration = {
  version: 5,
  name: 'delivery',
  up: `
CREATE TABLE deliveries (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  share_path TEXT,
  share_bytes INTEGER,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','uploaded','failed','revoke','revoked','expired')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  uploaded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_deliveries_queue ON deliveries (status, next_attempt_at);

CREATE TABLE cloud_link (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cloud_booth_id TEXT NOT NULL,
  booth_name TEXT NOT NULL,
  key_cipher TEXT NOT NULL,
  connected_by TEXT,
  connected_at TEXT NOT NULL,
  used_bytes INTEGER,
  cap_bytes INTEGER,
  usage_checked_at TEXT,
  last_contact_at TEXT,
  last_error TEXT
);
`
};
