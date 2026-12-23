import type { Migration } from './index';

/** Guests can order up to three sets of the same print. `price_centavos` is the total for all sets. */
export const m019_quantity: Migration = {
  version: 19,
  name: 'quantity',
  up: `
ALTER TABLE sessions ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 3);
`
};
