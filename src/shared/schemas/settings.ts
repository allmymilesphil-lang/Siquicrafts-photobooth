import { z } from 'zod';
import { hexColorSchema, optionalText, trimmed } from './common';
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
  /** Locks the kiosk window (no window controls, no Alt+Tab escape on supported OSes). */
  lockKioskWindow: z.boolean(),
  showConsentNotice: z.boolean(),
  consentNotice: optionalText(600, 'Consent notice')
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
  delivery: deliverySettingsSchema,
  retention: retentionSettingsSchema,
  locale: localeSettingsSchema,
  sync: syncSettingsSchema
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
    lockKioskWindow: true,
    showConsentNotice: true,
    consentNotice:
      'Your photos stay private. We keep them only to print and deliver your keepsakes, and they are deleted after the retention period.'
  },
  delivery: DEFAULT_QR_DELIVERY,
  retention: DEFAULT_RETENTION,
  locale: { language: 'en', timeZone: 'Asia/Manila', currency: 'PHP' },
  sync: { cloudEnabled: false, backendUrl: '' }
};
