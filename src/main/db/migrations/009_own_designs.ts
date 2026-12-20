import type { Migration } from './index';

/** Customer app: staff can let guests create their own design from scratch (on by default). */
export const m009_own_designs: Migration = {
  version: 9,
  name: 'own_designs',
  up: `
ALTER TABLE app_publish_state ADD COLUMN own_designs INTEGER NOT NULL DEFAULT 1;
`
};
