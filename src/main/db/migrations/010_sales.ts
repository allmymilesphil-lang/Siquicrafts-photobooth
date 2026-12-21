import type { Migration } from './index';

/**
 * Booth sales for SiquiCrafts Studio: staff mark a session paid (cash, GCash or other), and each completed session is
 * sent to the cloud as a small sales record (no photos, no personal details). sale_version goes up whenever the record
 * changes; the sync worker sends it until sale_synced_version catches up.
 */
export const m010_sales: Migration = {
  version: 10,
  name: 'sales',
  up: `
ALTER TABLE sessions ADD COLUMN paid_at TEXT;
ALTER TABLE sessions ADD COLUMN payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('cash','gcash','other'));
ALTER TABLE sessions ADD COLUMN paid_by TEXT;
ALTER TABLE sessions ADD COLUMN sale_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN sale_synced_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN sale_next_attempt_at TEXT;
ALTER TABLE sessions ADD COLUMN sale_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN sale_error TEXT;
UPDATE sessions SET sale_version = 1 WHERE status = 'completed' AND is_demo = 0;
CREATE INDEX idx_sessions_sale_sync ON sessions (sale_next_attempt_at) WHERE sale_version > sale_synced_version;
`
};
