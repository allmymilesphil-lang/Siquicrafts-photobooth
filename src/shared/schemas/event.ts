import { z } from 'zod';
import { calendarDateSchema, hexColorSchema, idSchema, optionalText, timeOfDaySchema, trimmed } from './common';
import { EMPTY_EVENT_DETAILS, eventDetailsSchema } from './eventDesign';
import { categoryIdSchema } from './eventTheme';
import { qrDeliverySchema, retentionSchema, sessionConfigSchema } from './sessionConfig';

export const EVENT_STATUSES = ['draft', 'active', 'archived'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const eventBrandingSchema = z.object({
  primaryColor: hexColorSchema,
  accentColor: hexColorSchema,
  welcomeTitle: trimmed(1, 80, 'Welcome title'),
  welcomeMessage: optionalText(240, 'Welcome message'),
  /** Asset id of imported welcome-screen artwork (PNG/JPEG). */
  welcomeArtworkAssetId: idSchema.nullable(),
  /** Asset id of the event or client logo. */
  logoAssetId: idSchema.nullable()
});
export type EventBranding = z.infer<typeof eventBrandingSchema>;

/** How the booth runs an event. */
export const eventBoothSchema = z.object({
  /** 'layout': one photo per photo spot of the design, plus extraShots. 'fixed': the "Photos to take" number. */
  photoCount: z.enum(['layout', 'fixed']),
  extraShots: z.number().int().min(0).max(7),
  /** 'included': guests see no products or prices, and get the event's prints per session. */
  prints: z.enum(['included', 'products']),
  passportStamp: z.boolean(),
  /** Offer the public templates while the event has no designs of its own. */
  publicTemplates: z.boolean()
});
export type EventBooth = z.infer<typeof eventBoothSchema>;
export const NEW_EVENT_BOOTH: EventBooth = { photoCount: 'layout', extraShots: 0, prints: 'included', passportStamp: false, publicTemplates: false };
/** Events made before these settings existed keep running as they did. */
export const OLD_EVENT_BOOTH: EventBooth = { photoCount: 'fixed', extraShots: 0, prints: 'products', passportStamp: true, publicTemplates: true };

export const scheduleSlotSchema = z
  .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), opensAt: timeOfDaySchema, closesAt: timeOfDaySchema })
  .refine((s) => s.opensAt < s.closesAt, { message: 'Closing time must be after opening time', path: ['closesAt'] });
export type ScheduleSlot = z.infer<typeof scheduleSlotSchema>;

export const eventInputSchema = z.object({
  name: trimmed(2, 120, 'Event name'),
  /** Id of the event's category (see event_categories). */
  eventType: categoryIdSchema,
  eventDate: calendarDateSchema,
  location: optionalText(160, 'Location'),
  organizerName: optionalText(120, 'Organizer'),
  organizerContact: optionalText(160, 'Organizer contact'),
  notes: optionalText(2000, 'Notes'),
  /** Names, age and message printed on the event's designs. */
  details: eventDetailsSchema.default(EMPTY_EVENT_DETAILS),
  branding: eventBrandingSchema,
  booth: eventBoothSchema.default(OLD_EVENT_BOOTH),
  sessionConfig: sessionConfigSchema,
  qrDelivery: qrDeliverySchema,
  retention: retentionSchema,
  schedule: z.array(scheduleSlotSchema).max(31)
});
export type EventInput = z.infer<typeof eventInputSchema>;

export interface BoothEvent extends EventInput {
  id: string;
  status: EventStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface EventListItem {
  id: string;
  name: string;
  eventType: string;
  eventDate: string;
  location: string;
  organizerName: string;
  status: EventStatus;
  isLive: boolean;
  sessionCount: number;
  updatedAt: string;
}

export const eventListFilterSchema = z.object({
  status: z.enum([...EVENT_STATUSES, 'all']).default('all'),
  search: z.string().trim().max(120).default('')
});
export type EventListFilter = z.infer<typeof eventListFilterSchema>;
