import type { Migration } from './index';

/**
 * Event Photo Booth Collection, stage 4: how the booth runs an event (photo count, included prints, stamp), and cut
 * guides per paper setup. Empty booth_json = an event made before this version, which keeps running as it did.
 */
export const m017_event_booth: Migration = {
  version: 17,
  name: 'event_booth',
  up: `
ALTER TABLE events ADD COLUMN booth_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE print_profiles ADD COLUMN cut_guides INTEGER NOT NULL DEFAULT 0;
`
};
