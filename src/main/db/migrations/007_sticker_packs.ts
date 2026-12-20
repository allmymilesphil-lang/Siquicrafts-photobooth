import type { Migration } from './index';

/** Uploaded sticker packs (SiquiCrafts' own or licensed artwork). Images are stored as assets of kind 'sticker'. */
export const m007_sticker_packs: Migration = {
  version: 7,
  name: 'sticker_packs',
  up: `
CREATE TABLE sticker_packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX sticker_packs_name ON sticker_packs (name COLLATE NOCASE);
CREATE TABLE custom_stickers (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES sticker_packs(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX custom_stickers_pack ON custom_stickers (pack_id, sort_order);
`
};
