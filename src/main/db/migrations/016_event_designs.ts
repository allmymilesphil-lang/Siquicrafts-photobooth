import type { Migration } from './index';

/**
 * Event Photo Booth Collection, stage 3: the names and message printed on an event's designs, and the designs
 * themselves (layout + theme + style). Each design owns one private template; version_id is the version it last made.
 */
export const m016_event_designs: Migration = {
  version: 16,
  name: 'event_designs',
  up: `
ALTER TABLE events ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE event_designs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL UNIQUE REFERENCES templates(id),
  version_id TEXT NOT NULL REFERENCES template_versions(id),
  layout_id TEXT NOT NULL,
  theme_id TEXT REFERENCES event_themes(id) ON DELETE SET NULL,
  look_json TEXT,
  options_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_event_designs_event ON event_designs (event_id, sort_order);
`
};
