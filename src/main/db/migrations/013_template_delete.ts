import type { Migration } from './index';

/**
 * Deleting a template from the Template Library hides it everywhere but keeps its row and versions, because past
 * sessions point at a template version to show, reprint and deliver their photos.
 */
export const m013_template_delete: Migration = {
  version: 13,
  name: 'template_delete',
  up: `ALTER TABLE templates ADD COLUMN deleted_at TEXT;`
};
