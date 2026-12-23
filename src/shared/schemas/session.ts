import { z } from 'zod';
import { MAX_STICKERS, STAMP_ID, STICKER_IDS } from '../stickers';
import { hexColorSchema, idSchema } from './common';
import type { OperatingMode } from './booth';
import { ownDesignSchema } from './ownDesign';
import type { SessionConfig } from './sessionConfig';
import { PARTIES, PHOTO_FILTERS, type Party, type PhotoFilter, type TemplateLayout, type TemplatePermissions } from './template';

/** Largest image accepted from the kiosk (base64 is decoded first). */
export const MAX_SESSION_IMAGE_BYTES = 25 * 1024 * 1024;
const base64 = z
  .string()
  .max(Math.ceil((MAX_SESSION_IMAGE_BYTES * 4) / 3) + 4, 'Image is too large')
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Image data is not valid');

/* ---------- Kiosk → main ---------- */
export const startSessionSchema = z.object({
  templateId: idSchema,
  productId: idSchema.nullable().default(null),
  /** Set when the guest scanned a Session Pass (customer app). */
  passTokenHash: z.string().regex(/^[0-9a-f]{64}$/).nullable().default(null)
});
export const kioskTemplatesSchema = z.object({ productId: idSchema.nullable().default(null) });

export const savePhotoSchema = z.object({
  sessionId: idSchema,
  captureIndex: z.number().int().min(1).max(8),
  /** JPEG bytes, base64. */
  data: base64
});

export { PARTIES, type Party };

/** How far a photo is zoomed in and moved inside its spot. x and y go from -1 to 1 of the hidden part of the photo. */
export const MAX_ZOOM = 2.5;
export const photoCropSchema = z.object({
  photo: z.number().int().min(1).max(8),
  zoom: z.number().min(1).max(MAX_ZOOM),
  x: z.number().min(-1).max(1),
  y: z.number().min(-1).max(1)
});
export type PhotoCrop = z.infer<typeof photoCropSchema>;
export const MAX_BRIGHTNESS = 30;

/** Most sets of prints a guest can order in one session. */
export const MAX_QUANTITY = 3;

/** What the customer chose. Checked against the template's permissions in the main process. */
/** A sticker a guest placed on their print, in template pixels (center point). */
export const placedStickerSchema = z.object({
  id: z.union([z.enum([...STICKER_IDS, STAMP_ID] as [string, ...string[]]), z.string().regex(/^custom:[0-9a-f-]{36}$/i)]),
  x: z.number().min(-1000).max(20000),
  y: z.number().min(-1000).max(20000),
  size: z.number().min(20).max(5000),
  rotation: z.number().min(-360).max(360).default(0)
});
export type PlacedSticker = z.infer<typeof placedStickerSchema>;

export const customizationSchema = z.object({
  customerName: z.string().max(60).default(''),
  personalMessage: z.string().max(160).default(''),
  showDate: z.boolean().default(true),
  color: hexColorSchema.nullable().default(null),
  filter: z.enum(PHOTO_FILTERS).default('original'),
  stickers: z.array(placedStickerSchema).max(MAX_STICKERS + 1).default([]),
  /** Set when the guest made their own design in the customer app (replaces the design's artwork). */
  own: ownDesignSchema.nullable().default(null),
  /**
   * Which photo goes in each photo spot: one photo number (1 = first photo taken) per spot, in the design's
   * capture order. Null = photos in the order they were taken.
   */
  arrangement: z.array(z.number().int().min(1).max(8)).max(8).nullable().default(null),
  party: z.enum(PARTIES).default('classic'),
  crops: z.array(photoCropSchema).max(8).default([]),
  /** Percent brighter or darker, for the photos only. */
  brightness: z.number().int().min(-MAX_BRIGHTNESS).max(MAX_BRIGHTNESS).default(0)
});
export type Customization = z.infer<typeof customizationSchema>;

export const completeSessionSchema = z.object({
  sessionId: idSchema,
  customization: customizationSchema,
  /** Final print, PNG bytes as base64, rendered by the shared template renderer. */
  finalPng: base64,
  /** Smaller JPEG copy of the final print for QR delivery (base64). Absent when delivery is off. */
  shareJpeg: base64.nullable().default(null),
  /** Short looping GIF (boomerang) recorded after the photos, delivered with the photo by QR. Absent when off. */
  clipGif: base64.nullable().default(null),
  /** Sets of prints: the product's copies and price, this many times. Always 1 without a product. */
  quantity: z.number().int().min(1).max(MAX_QUANTITY).default(1)
});

/** Paying before the camera opens: with SiquiCrafts credits (the pay QR in the guest's app), or to staff, who enter the booth PIN. */
export const kioskPayCreditsSchema = z.object({ sessionId: idSchema, quantity: z.number().int().min(1).max(MAX_QUANTITY), payCode: z.string().min(1).max(40) });
export const kioskPayStaffSchema = z.object({
  sessionId: idSchema,
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  method: z.enum(['cash', 'gcash']),
  pin: z.string().regex(/^\d{4,8}$/)
});

export const changeDesignSchema = z.object({ sessionId: idSchema, templateId: idSchema });

/** What will come out of the printer for one set, in whole sheets. `perSheet` is null when it isn't known yet. */
export interface PrintPlan {
  copies: number;
  perSheet: number | null;
}
/** Where a guest's print is, from the booth's own print queue. 'sent' = the computer handed it to the printer. */
export type GuestPrintState = 'none' | 'waiting' | 'sending' | 'sent' | 'failed';

export const saveProgressSchema = z.object({ sessionId: idSchema, customization: customizationSchema });

/** An unfinished session the booth can continue. Says nothing about the guest and shows no photo. */
export interface InterruptedSession {
  sessionId: string;
  photosTaken: number;
  photosTotal: number;
  /** Paid before the camera: only staff can continue it, with the booth PIN. */
  paid: boolean;
}

export interface ResumedSession {
  session: StartedSession;
  startedAt: string;
  photos: Array<{ number: number; url: string }>;
  customization: Customization | null;
  retakesUsed: number;
}

export const reportCameraSchema = z.object({
  ok: z.boolean(),
  label: z.string().max(200).default(''),
  width: z.number().int().min(0).max(10000).default(0),
  height: z.number().int().min(0).max(10000).default(0),
  error: z.string().max(300).default('')
});
export type CameraReport = z.infer<typeof reportCameraSchema>;

/** A template as the kiosk sees it: enough to draw it, nothing else. */
export interface KioskTemplate {
  id: string;
  name: string;
  formatId: string;
  formatName: string;
  previewUrl: string | null;
  photoSlots: number;
  /** Groups this design is suggested to. */
  parties: Party[];
  /** To draw the design with sample pictures before the session starts. */
  layout: TemplateLayout;
  assetUrls: Record<string, string>;
}

export interface StartedSession {
  sessionId: string;
  shortCode: string;
  config: SessionConfig;
  template: {
    id: string;
    versionId: string;
    name: string;
    layout: TemplateLayout;
    permissions: TemplatePermissions;
    assetUrls: Record<string, string>;
    /** Capture indexes in the order photos are taken. */
    captureOrder: number[];
  };
  eventName: string | null;
  /** `priceCentavos` is for one set. */
  product: { id: string; name: string; priceCentavos: number; copies: number } | null;
  quantity: number;
  /** The guest pays before the camera opens. */
  payFirst: boolean;
  paid: boolean;
  /** Whether the print will be sent to a printer automatically when the session finishes. */
  autoPrint: boolean;
}

/** A product as the kiosk shows it. */
export interface KioskProduct {
  id: string;
  name: string;
  description: string;
  kind: string;
  priceCentavos: number;
  copies: number;
  formatId: string;
  formatName: string;
}

/* ---------- Admin ---------- */
export const SESSION_STATUSES = ['in_progress', 'completed', 'abandoned', 'failed'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const sessionListSchema = z.object({
  status: z.enum([...SESSION_STATUSES, 'all']).default('completed'),
  eventId: z.union([idSchema, z.literal('all'), z.literal('tourist')]).default('all'),
  search: z.string().trim().max(20).default(''),
  /** Only sessions whose photos are still on this booth. */
  withPhotos: z.boolean().default(false),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0)
});
export type SessionListFilter = z.infer<typeof sessionListSchema>;

/** How a booth session was paid. Staff mark it at the booth; Studio shows it as a booth sale. */
export const PAYMENT_METHODS = ['cash', 'gcash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** How a session was actually paid, including SiquiCrafts credits from the guest's account (Session Pass). */
export type SalePaymentMethod = PaymentMethod | 'credits';
export const PAYMENT_METHOD_LABEL: Record<SalePaymentMethod, string> = { cash: 'Cash', gcash: 'GCash', other: 'Other', credits: 'Credits' };
/** The credits on the account behind a session's Session Pass. */
export interface CreditInfo {
  state: 'ok' | 'no_pass' | 'no_account' | 'not_connected' | 'offline' | 'error';
  message: string | null;
  /** Customer's first name, if they gave one. */
  name: string | null;
  balance: number | null;
  /** Credits this session costs (its price in pesos). */
  price: number | null;
}
export const markPaidSchema = z.object({ id: idSchema, method: z.enum(PAYMENT_METHODS).nullable() });

export interface SessionSummary {
  id: string;
  shortCode: string;
  status: SessionStatus;
  mode: OperatingMode;
  eventId: string | null;
  eventName: string | null;
  templateName: string | null;
  templateVersion: number | null;
  photoCount: number;
  startedAt: string;
  completedAt: string | null;
  finalUrl: string | null;
  photosDeletedAt: string | null;
  isDemo: boolean;
  productName: string | null;
  priceCentavos: number | null;
  printStatus: string;
  /** Set when staff marked the session paid. */
  paidAt: string | null;
  paymentMethod: SalePaymentMethod | null;
  /** The guest scanned a Session Pass, so the session can be paid with their SiquiCrafts credits. */
  hasPass: boolean;
  /** Sales record for SiquiCrafts Studio: 'none' (not a sale: demo or unfinished), 'waiting' or 'sent'. */
  saleSync: 'none' | 'waiting' | 'sent';
}

export interface SessionDetail extends SessionSummary {
  customization: Customization | null;
  config: SessionConfig;
  retakesUsed: number;
  originals: Array<{ captureIndex: number; url: string; width: number | null; height: number | null }>;
  finalSize: { width: number; height: number } | null;
}

export interface CameraStatus {
  state: 'connected' | 'disconnected' | 'not_configured';
  label: string;
  detail: string;
  checkedAt: string | null;
}

export interface DisplayInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  scaleFactor: number;
  internal: boolean;
  primary: boolean;
  touch: 'available' | 'unavailable' | 'unknown';
}

/** The booth reading the touchscreen itself: 'working' means the touchscreen was found and is held by the booth. */
export type TouchStatus = 'off' | 'not-built' | 'no-permission' | 'not-found' | 'busy' | 'working';

export interface DevicesInfo {
  platform: string;
  cameraAccess: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'not-required';
  camera: CameraStatus;
  displays: DisplayInfo[];
  /** Mac only. It runs while the booth screen is open. */
  directTouch: { supported: boolean; status: TouchStatus };
  /** The display the kiosk will open on with current settings, and why. */
  kioskTarget: { displayId: number; reason: string };
}

export type { PhotoFilter };
