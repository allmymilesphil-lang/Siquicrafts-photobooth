import type { Migration } from './index';

/**
 * Phase 3: photo capture. Sessions record the exact template version used and what the customer chose.
 * Photo files live in the booth's data folder; rows in session_files point to them.
 */
export const m003_capture: Migration = {
  version: 3,
  name: 'capture',
  up: `
ALTER TABLE sessions ADD COLUMN template_id TEXT REFERENCES templates(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN template_version_id TEXT REFERENCES template_versions(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN photo_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN customization_json TEXT;
ALTER TABLE sessions ADD COLUMN retakes_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN photos_deleted_at TEXT;

-- Original photos (kind 'original', capture_index 1..8) and the final print (kind 'final', capture_index 0).
CREATE TABLE session_files (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('original','final')),
  capture_index INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_session_files_slot ON session_files (session_id, kind, capture_index);
CREATE INDEX idx_sessions_status_started ON sessions (status, started_at);
`
};
