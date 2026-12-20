import type { Migration } from './index';

/**
 * Customer app (Phase 5): which designs and sticker packs are published to the app, the public image addresses
 * already uploaded, publish status, and which session came from a Session Pass (hash only).
 */
export const m008_customer_app: Migration = {
  version: 8,
  name: 'customer_app',
  up: `
ALTER TABLE templates ADD COLUMN in_app INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sticker_packs ADD COLUMN in_app INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN pass_token_hash TEXT;
CREATE TABLE app_published_assets (
  sha256 TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);
CREATE TABLE app_publish_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  published_at TEXT,
  catalog_hash TEXT,
  last_error TEXT,
  changed_at TEXT
);
INSERT INTO app_publish_state (id) VALUES (1);
`
};
