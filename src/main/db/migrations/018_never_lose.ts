import type { Migration } from './index';

/**
 * "Never lose a session": what the guest chose is saved as they go, so a crash or power cut can be resumed.
 * booth_state holds small facts about this booth that are not settings (kiosk was open, backup folder, paper loaded).
 */
export const m018_never_lose: Migration = {
  version: 18,
  name: 'never_lose',
  up: `
ALTER TABLE sessions ADD COLUMN progress_json TEXT;
ALTER TABLE sessions ADD COLUMN last_activity_at TEXT;
CREATE INDEX idx_sessions_open ON sessions (last_activity_at) WHERE status = 'in_progress';
CREATE TABLE booth_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`
};
