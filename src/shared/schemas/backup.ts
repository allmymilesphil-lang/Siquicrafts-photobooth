import { z } from 'zod';

/** Owner choices for the backup. The folder itself is picked in a system dialog, never typed or sent by the screen. */
export const backupOptionsSchema = z.object({
  /** Back up once a day by itself while the drive is connected. */
  automatic: z.boolean(),
  /** Finished sessions' photos too. Off by default: the drive then holds no guest photos. */
  includePhotos: z.boolean()
});
export type BackupOptions = z.infer<typeof backupOptionsSchema>;

export interface BackupStatus extends BackupOptions {
  /** Chosen folder, or null when backup is not set up. */
  folder: string | null;
  /** The drive or folder can be reached right now. */
  reachable: boolean;
  /** The folder is on the same disk as the booth's data, so it would be lost together with the Mac. */
  sameDisk: boolean;
  running: boolean;
  lastBackupAt: string | null;
  lastBytes: number | null;
  /** Why the last try failed; null when the last one worked. */
  lastError: string | null;
}

/** What a chosen backup contains, shown before the owner confirms restoring it. */
export interface BackupPreview {
  /** Identifies the checked backup for the restore call. */
  token: string;
  createdAt: string;
  boothName: string;
  sameBooth: boolean;
  events: number;
  templates: number;
  completedSessions: number;
  hasPhotos: boolean;
}
