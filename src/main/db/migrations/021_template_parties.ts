import type { Migration } from './index';

/** Which groups (Classic, Couple, Barkada, Family) a template is suggested to at the booth. JSON list; empty = no suggestion. */
export const m021_template_parties: Migration = {
  version: 21,
  name: 'template_parties',
  up: `ALTER TABLE templates ADD COLUMN parties_json TEXT NOT NULL DEFAULT '[]';`
};
