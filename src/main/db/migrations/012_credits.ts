import type { Migration } from './index';

/**
 * SiquiCrafts credits: a guest who scanned a Session Pass can pay the session from the credits on their account.
 * credits_centavos records what was taken (the cloud keeps the real balance). payment_method stays 'other' for such
 * sessions because the column's check only allows cash, gcash and other; the app shows and syncs them as "credits".
 */
export const m012_credits: Migration = {
  version: 12,
  name: 'credits',
  up: `ALTER TABLE sessions ADD COLUMN credits_centavos INTEGER;`
};
