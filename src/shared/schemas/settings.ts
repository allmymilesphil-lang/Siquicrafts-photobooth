import { cloudSettingsSchema } from './delivery';
import { z } from 'zod';
import { hexColorSchema, optionalText, trimmed } from './common';
import { PHOTO_FILTERS } from './template';
import {
  DEFAULT_QR_DELIVERY,
  DEFAULT_RETENTION,
  DEFAULT_SESSION_CONFIG,
  qrDeliverySchema,
  retentionSchema,
  sessionConfigSchema
} from './sessionConfig';

/**
 * Application settings are stored per section as validated JSON.
 * Each section has its own schema and defaults so new sections can be added without migrations.
 */
export const businessSettingsSchema = z.object({
  businessName: trimmed(1, 80, 'Business name'),
  tagline: optionalText(140, 'Tagline'),
  contactEmail: z.union([z.literal(''), z.string().trim().email('Enter a valid email')]).default(''),
  contactPhone: optionalText(40, 'Phone'),
  facebookPage: optionalText(160, 'Facebook page')
});

export const boothSettingsSchema = z.object({
  boothName: trimmed(1, 80, 'Booth name'),
  locationName: optionalText(120, 'Location'),
  municipality: optionalText(80, 'Municipality')
});

export const touristModeSettingsSchema = z.object({
  welcomeTitle: trimmed(1, 80, 'Welcome title'),
  welcomeMessage: optionalText(240, 'Welcome message'),
  primaryColor: hexColorSchema,
  accentColor: hexColorSchema,
  sessionConfig: sessionConfigSchema
});

export const kioskSettingsSchema = z.object({
  /** Seconds of no touch before the kiosk returns to the welcome screen. */
  inactivityTimeoutSeconds: z.number().int().min(15).max(600),
  /** Seconds the thank-you screen stays before resetting. */
  thankYouSeconds: z.number().int().min(3).max(60),
  /** Guests pay for a product before the camera opens. */
  payFirst: z.boolean().default(true),
  /** Locks the kiosk window (no window controls, no Alt+Tab escape on supported OSes). */
  lockKioskWindow: z.boolean(),
  /** Installed Mac app only: open the booth app by itself when the Mac starts. */
  openAtLogin: z.boolean(),
  showConsentNotice: z.boolean(),
  consentNotice: optionalText(600, 'Consent notice'),
  /** Looks guests can choose after their photos, for every design. Built into the booth (not per template). */
  photoFilters: z.array(z.enum(PHOTO_FILTERS)).min(1, 'Choose at least one filter'),
  defaultPhotoFilter: z.enum(PHOTO_FILTERS),
  /** Island stickers guests can add on the "Make it yours" screen. */
  stickersEnabled: z.boolean(),
  /** After the photos, record a 2-second moving clip (boomerang GIF) that guests download with their photo. */
  movingClip: z.boolean(),
  /** The computer's own voice counts down and says "Smile!". Guests can turn the sound off on the welcome screen. */
  voice: z.boolean().default(true),
  /** Name of the voice on this computer. Empty = the booth picks one. */
  voiceName: z.string().max(200).default(''),
  /** Travel-style stamp with the place and date, added to each print (guests can move or remove it). */
  passportStamp: z.boolean(),
  /** Place on the stamp in Tourist Mode (events use the event name). */
  stampPlace: trimmed(1, 40, 'Stamp place')
});

export const CAPTURE_RESOLUTIONS = ['1280x720', '1920x1080', '3840x2160'] as const;
export type CaptureResolution = (typeof CAPTURE_RESOLUTIONS)[number];

/**
 * Booth hardware choices. The camera is a webcam reached through the operating system (built-in or USB).
 * Professional cameras need dedicated drivers and are not supported yet.
 */
export const hardwareSettingsSchema = z.object({
  /** Browser media device id of the chosen webcam. Empty = the system's default camera. */
  cameraDeviceId: z.string().max(300).default(''),
  /** Label shown to staff; device ids are not human readable. */
  cameraLabel: z.string().max(200).default(''),
  /** Requested capture size. The camera may deliver less; the actual size is shown in Devices. */
  captureResolution: z.enum(CAPTURE_RESOLUTIONS).default('1920x1080'),
  /** Which screen the customer kiosk opens on: 'auto' = an external screen if one is connected. */
  kioskDisplay: z.union([z.literal('auto'), z.literal('primary'), z.number().int()]).default('auto'),
  /** Hides the mouse pointer on the customer screen (for touchscreens). */
  hideCursor: z.boolean().default(false),
  /** Mac only: the booth reads the touchscreen itself, so taps don't use the mouse pointer. */
  directTouch: z.boolean().default(false)
});

export const deliverySettingsSchema = qrDeliverySchema;
export const retentionSettingsSchema = retentionSchema;

export const localeSettingsSchema = z.object({
  language: z.enum(['en']),
  /** Fixed for now; kept as a setting so future locations can differ. */
  timeZone: z.literal('Asia/Manila'),
  currency: z.literal('PHP')
});

export const syncSettingsSchema = z.object({
  /** Cloud backend is not connected in Phase 1. */
  cloudEnabled: z.boolean(),
  backendUrl: z.union([z.literal(''), z.string().url('Enter a full https:// URL')]).default('')
});

export const SETTINGS_SCHEMAS = {
  business: businessSettingsSchema,
  booth: boothSettingsSchema,
  touristMode: touristModeSettingsSchema,
  kiosk: kioskSettingsSchema,
  hardware: hardwareSettingsSchema,
  delivery: deliverySettingsSchema,
  retention: retentionSettingsSchema,
  locale: localeSettingsSchema,
  sync: syncSettingsSchema,
  cloud: cloudSettingsSchema
} as const;

export type SettingsSection = keyof typeof SETTINGS_SCHEMAS;
export const SETTINGS_SECTIONS = Object.keys(SETTINGS_SCHEMAS) as SettingsSection[];
export type SettingsMap = { [K in SettingsSection]: z.infer<(typeof SETTINGS_SCHEMAS)[K]> };

export const DEFAULT_SETTINGS: SettingsMap = {
  business: {
    businessName: 'SiquiCrafts',
    tagline: 'Island memories, crafted to keep',
    contactEmail: '',
    contactPhone: '',
    facebookPage: ''
  },
  booth: { boothName: 'SiquiCrafts Photo Booth', locationName: '', municipality: '' },
  touristMode: {
    welcomeTitle: 'Capture your Siquijor memories',
    welcomeMessage: 'Strike a pose and take home a keepsake from the island.',
    primaryColor: '#03AE9E',
    accentColor: '#F7931E',
    sessionConfig: DEFAULT_SESSION_CONFIG
  },
  kiosk: {
    inactivityTimeoutSeconds: 60,
    thankYouSeconds: 10,
    payFirst: true,
    lockKioskWindow: true,
    openAtLogin: false,
    showConsentNotice: true,
    consentNotice:
      'Your photos stay private. We keep them only to print and deliver your keepsakes, and they are deleted after the retention period.',
    photoFilters: [...PHOTO_FILTERS],
    defaultPhotoFilter: 'original',
    stickersEnabled: true,
    movingClip: true,
    voice: true,
    voiceName: '',
    passportStamp: true,
    stampPlace: 'Siquijor Island'
  },
  hardware: { cameraDeviceId: '', cameraLabel: '', captureResolution: '1920x1080', kioskDisplay: 'auto', hideCursor: false, directTouch: false },
  delivery: DEFAULT_QR_DELIVERY,
  retention: DEFAULT_RETENTION,
  locale: { language: 'en', timeZone: 'Asia/Manila', currency: 'PHP' },
  sync: { cloudEnabled: false, backendUrl: '' },
  // Public values of the SiquiCrafts Supabase project (the website uses the same ones).
  cloud: {
    projectUrl: 'https://svcvqruxjujcrmehbfbh.supabase.co',
    publishableKey: 'sb_publishable_MZ-mP95xbaCoMH2Co-Jctw_u6yJizEj',
    downloadPageUrl: '',
    appPageUrl: ''
  }
};
