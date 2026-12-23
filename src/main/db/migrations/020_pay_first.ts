import type { Migration } from './index';

/**
 * Guests pay before the camera opens.
 * pay_first:     this session needs a payment before its first photo.
 * credits_tried: the booth asked the cloud to take credits and does not know yet whether it did.
 * refund_due:    credits may have been taken for a session that ended without a print, or was then paid another way.
 */
export const m020_pay_first: Migration = {
  version: 20,
  name: 'pay_first',
  up: `
ALTER TABLE sessions ADD COLUMN pay_first INTEGER NOT NULL DEFAULT 0 CHECK (pay_first IN (0, 1));
ALTER TABLE sessions ADD COLUMN credits_tried INTEGER NOT NULL DEFAULT 0 CHECK (credits_tried IN (0, 1));
ALTER TABLE sessions ADD COLUMN refund_due INTEGER NOT NULL DEFAULT 0 CHECK (refund_due IN (0, 1));
CREATE INDEX idx_sessions_refund_due ON sessions (refund_due) WHERE refund_due = 1;
`
};
