import { z } from 'zod';

/**
 * How a photo session runs. Used by Tourist Mode defaults and overridden per event.
 * Ranges are deliberately conservative; they can be widened once real hardware is tested.
 */
export const sessionConfigSchema = z.object({
  photosPerSession: z.number().int().min(1).max(8),
  /**
   * Photos the camera takes. Guests then pick their favourites for the design's photo spots and arrange them.
   * A design with more spots than this takes one photo per spot.
   */
  shotsToTake: z.number().int().min(1).max(8).default(6),
  countdownSeconds: z.number().int().min(1).max(15),
  captureIntervalSeconds: z.number().int().min(0).max(30),
  mirrorPreview: z.boolean(),
  retakesAllowed: z.boolean(),
  maxRetakes: z.number().int().min(0).max(5),
  printQuantity: z.number().int().min(0).max(10),
  autoPrint: z.boolean()
});
export type SessionConfig = z.infer<typeof sessionConfigSchema>;

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  photosPerSession: 4,
  shotsToTake: 6,
  countdownSeconds: 5,
  captureIntervalSeconds: 3,
  mirrorPreview: true,
  retakesAllowed: true,
  maxRetakes: 1,
  printQuantity: 1,
  autoPrint: false
};

export const qrDeliverySchema = z.object({
  enabled: z.boolean(),
  /** How long a Photo Collection QR link stays valid. */
  linkExpiryDays: z.number().int().min(1).max(365),
  includeOriginals: z.boolean(),
  includeFinalArtwork: z.boolean()
});
export type QrDeliveryConfig = z.infer<typeof qrDeliverySchema>;

export const DEFAULT_QR_DELIVERY: QrDeliveryConfig = {
  enabled: true,
  linkExpiryDays: 7,
  includeOriginals: false,
  includeFinalArtwork: true
};

export const retentionSchema = z.object({
  /** Days to keep photos on this booth after a session. 0 = keep until deleted manually. */
  localRetentionDays: z.number().int().min(0).max(3650),
  /** Days to keep photos in cloud delivery storage. */
  cloudRetentionDays: z.number().int().min(1).max(3650)
});
export type RetentionConfig = z.infer<typeof retentionSchema>;

export const DEFAULT_RETENTION: RetentionConfig = { localRetentionDays: 90, cloudRetentionDays: 7 };
