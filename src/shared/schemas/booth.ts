import { z } from 'zod';
import { idSchema } from './common';
import type { SessionConfig } from './sessionConfig';
import type { KioskStickerPack } from './stickerPacks';

export const OPERATING_MODES = ['tourist', 'event'] as const;
export type OperatingMode = (typeof OPERATING_MODES)[number];

export const setModeInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('tourist') }),
  z.object({ mode: z.literal('event'), eventId: idSchema })
]);
export type SetModeInput = z.infer<typeof setModeInputSchema>;

export interface OperatingState {
  mode: OperatingMode;
  activeEventId: string | null;
  activeEventName: string | null;
  changedAt: string | null;
}

/** Everything the customer-facing kiosk needs. Contains no admin data. */
export interface KioskConfig {
  mode: OperatingMode;
  boothName: string;
  businessName: string;
  eventId: string | null;
  eventName: string | null;
  welcomeTitle: string;
  welcomeMessage: string;
  primaryColor: string;
  accentColor: string;
  welcomeArtworkUrl: string | null;
  logoUrl: string | null;
  sessionConfig: SessionConfig;
  inactivityTimeoutSeconds: number;
  showConsentNotice: boolean;
  consentNotice: string;
  /** Seconds the thank-you screen stays before resetting. */
  thankYouSeconds: number;
  camera: { deviceId: string; width: number; height: number };
  hideCursor: boolean;
  stickersEnabled: boolean;
  /** Uploaded sticker packs that are turned on (shown after the built-in island stickers). */
  stickerPacks: KioskStickerPack[];
  /** The customer app is set up (Session Pass scanning shows on the welcome screen). */
  customerAppEnabled: boolean;
  /** Guests can pay with SiquiCrafts credits here (the booth is connected to the cloud). */
  creditsEnabled: boolean;
  passportStamp: boolean;
  /** Record a moving clip after the photos (only when QR photo delivery is connected, since it is digital only). */
  movingClip: boolean;
  /** The computer's voice speaks the countdown; `voiceName` empty = the booth picks one. */
  voice: boolean;
  voiceName: string;
  /** Place shown on the passport stamp: the event name in Event Mode, otherwise the Tourist Mode place. */
  stampPlace: string;
}

export type HardwareState = 'connected' | 'disconnected' | 'not_configured' | 'simulated';

export interface ConnectivityStatus {
  online: boolean;
  checkedAt: string;
  /** How online status was determined, shown to the admin for transparency. */
  method: string;
}

export interface OverviewData {
  operating: OperatingState;
  kioskOpen: boolean;
  today: {
    date: string;
    completedSessions: number;
    printJobs: { total: number; completed: number; failed: number; pending: number };
  };
  pendingUploads: number;
  camera: { state: HardwareState; detail: string };
  printer: { state: HardwareState; detail: string };
  internet: ConnectivityStatus;
  recentSessions: Array<{
    id: string;
    shortCode: string;
    status: string;
    mode: OperatingMode;
    eventName: string | null;
    startedAt: string;
    completedAt: string | null;
  }>;
  upcomingEvents: Array<{ id: string; name: string; eventDate: string; status: string }>;
}

export const kioskExitInputSchema = z.object({ pin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits') });
/** "Forgot PIN?" on the booth screen: an owner signs in with their admin account instead. */
export const kioskExitAccountInputSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256)
});
export { idSchema };
