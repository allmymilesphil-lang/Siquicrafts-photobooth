import type { Migration } from './index';

/**
 * Phase 2: print formats, template collections, versioned templates and event assignment.
 * Template versions are immutable: saving a template always creates a new version row,
 * and sessions (Phase 3) will reference the exact version they used.
 */
export const m002_templates: Migration = {
  version: 2,
  name: 'templates',
  up: `
CREATE TABLE seed_runs (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE print_formats (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  width_mm REAL NOT NULL,
  height_mm REAL NOT NULL,
  dpi INTEGER NOT NULL,
  bleed_mm REAL NOT NULL DEFAULT 0,
  safe_mm REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE template_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  accent_color TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('active','archived')) DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  collection_id TEXT REFERENCES template_collections(id) ON DELETE SET NULL,
  format_id TEXT NOT NULL REFERENCES print_formats(id) ON DELETE RESTRICT,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  status TEXT NOT NULL CHECK (status IN ('draft','enabled','disabled','archived')),
  current_version_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_templates_collection ON templates (collection_id, status);

CREATE TABLE template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  layout_json TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  preview_asset_id TEXT REFERENCES assets(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT,
  sync_state TEXT NOT NULL DEFAULT 'pending',
  UNIQUE (template_id, version)
);

CREATE TABLE event_templates (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, template_id)
);
`
};
