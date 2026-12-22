import type { Migration } from './index';

/**
 * Event Photo Booth Collection, stage 2: event categories the administrator manages, and event themes (artwork and
 * colors) kept apart from photo layouts. events.event_type keeps holding the category id: the built-in ids below are
 * the old fixed event types, so existing events keep their category.
 */
export const m015_event_themes: Migration = {
  version: 15,
  name: 'event_themes',
  up: `
CREATE TABLE event_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO event_categories (id, name, sort_order, created_at, updated_at)
SELECT column1, column2, column3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM (VALUES
  ('wedding', 'Wedding', 1),
  ('debut', 'Debut', 2),
  ('birthday', 'Birthday', 3),
  ('baptism', 'Baptism / Christening', 4),
  ('baby-shower', 'Baby Shower', 5),
  ('anniversary', 'Anniversary', 6),
  ('graduation', 'Graduation', 7),
  ('family-reunion', 'Family Reunion', 8),
  ('corporate', 'Corporate Event', 9),
  ('festival', 'Fiesta', 10),
  ('christmas-party', 'Christmas Party', 11),
  ('other', 'Other Celebrations', 1000)
);
-- The old "Private event" type stays only on booths that used it.
INSERT INTO event_categories (id, name, sort_order, created_at, updated_at)
SELECT 'private', 'Private event', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM events WHERE event_type = 'private');

CREATE TABLE event_themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category_id TEXT NOT NULL REFERENCES event_categories(id) ON DELETE RESTRICT,
  enabled INTEGER NOT NULL DEFAULT 1,
  cover_asset_id TEXT REFERENCES assets(id),
  style_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One image per role and print format; layout_id '' = every layout of the format, otherwise only that layout.
CREATE TABLE event_theme_art (
  theme_id TEXT NOT NULL REFERENCES event_themes(id) ON DELETE CASCADE,
  layout_group TEXT NOT NULL CHECK (layout_group IN ('landscape','portrait','strip')),
  layout_id TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('background','overlay','decoration')),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  placement_json TEXT,
  PRIMARY KEY (theme_id, layout_group, layout_id, role)
);
`
};
