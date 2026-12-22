import type { Migration } from './index';

/**
 * Pocket Memories prints several small pieces on one sheet: 8 mini strips (24 x 72 mm, 4 across, 2 down) or
 * 4 cards (48 x 72 mm, 2 x 2). per_sheet only allows 1 or 2, so a paper setup that prints a grid stores the
 * number of pieces here (4 or 8) and keeps per_sheet at 1. Empty = use per_sheet as before.
 */
export const m014_sheet_grid: Migration = {
  version: 14,
  name: 'sheet_grid',
  up: `ALTER TABLE print_profiles ADD COLUMN sheet_grid INTEGER CHECK (sheet_grid IS NULL OR sheet_grid IN (4, 8));`
};
