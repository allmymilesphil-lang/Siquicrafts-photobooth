import { z } from 'zod';

/** Largest share copy the booth uploads (the cloud also refuses anything bigger). */
export const MAX_SHARE_JPEG_BYTES = 3 * 1024 * 1024;
/** Longest side of the share copy in pixels. */
export const SHARE_MAX_SIDE = 1800;
/** Largest moving clip (GIF) the booth uploads with a session (the cloud also refuses anything bigger). */
export const MAX_CLIP_GIF_BYTES = 4 * 1024 * 1024;
/** Hard upper limit for how long a download link can live, whatever the settings say. */
export const MAX_LINK_DAYS = 90;

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || ((u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.protocol === 'http:');
    } catch {
      return false;
    }
  }, 'Enter a full https:// address');

/**
 * Cloud connection settings. The project address and publishable key are public values (the website ships them too);
 * the booth's own secret key is never stored here: it is kept encrypted by the operating system.
 */
export const cloudSettingsSchema = z.object({
  projectUrl: z.union([z.literal(''), httpsUrl]).default(''),
  publishableKey: z.string().trim().max(200).default(''),
  /** Customer download page, e.g. https://siquicraft.com/photos.html. The QR code points here. */
  downloadPageUrl: z.union([z.literal(''), httpsUrl]).default(''),
  /** Customer app page (Session Pass designs), e.g. https://siquicraft.pages.dev/booth. Empty = not set up. */
  appPageUrl: z.union([z.literal(''), httpsUrl]).default('')
});
export type CloudSettings = z.infer<typeof cloudSettingsSchema>;

export const cloudConnectSchema = z.object({
  boothName: z.string().trim().min(2, 'Booth name is too short').max(80),
  email: z.string().trim().email('Enter the owner account email'),
  password: z.string().min(1, 'Enter the password').max(200)
});

export const DELIVERY_STATUSES = ['waiting', 'uploaded', 'failed', 'revoke', 'revoked', 'expired'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface DeliveryInfo {
  sessionId: string;
  shortCode: string;
  status: DeliveryStatus;
  url: string;
  expiresAt: string;
  uploadedAt: string | null;
  lastError: string | null;
  attempts: number;
  createdAt: string;
}

export interface CloudStatus {
  connected: boolean;
  boothName: string | null;
  connectedAt: string | null;
  /** True when the booth can hand out QR codes: connected and a download page address is set. */
  ready: boolean;
  settings: CloudSettings;
  usage: { usedBytes: number; capBytes: number; checkedAt: string } | null;
  lastError: string | null;
  lastContactAt: string | null;
  counts: { waiting: number; uploaded: number; failed: number };
  secureStorage: boolean;
}

/** What the kiosk thank-you screen needs to draw the QR code. */
export interface KioskDelivery {
  url: string;
  expiresAt: string;
}
