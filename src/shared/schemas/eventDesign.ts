import { z } from 'zod';
import { EVENT_LAYOUTS } from '../eventLayouts';
import { hexColorSchema, idSchema, optionalText } from './common';
import { placementSchema, THEME_ANCHORS, themeArtSchema, themeStyleSchema } from './eventTheme';
import { layoutSchema } from './template';
import { TEMPLATE_FONTS } from './templateConstants';

/* ---------- Details printed on an event's designs ---------- */
export const eventDetailsSchema = z.object({
  brideName: optionalText(60, "Bride's name"),
  groomName: optionalText(60, "Groom's name"),
  celebrant: optionalText(80, 'Celebrant'),
  age: z.number().int().min(1, 'Age must be 1 to 150').max(150, 'Age must be 1 to 150').nullable().default(null),
  message: optionalText(120, 'Message')
});
export type EventDetails = z.infer<typeof eventDetailsSchema>;
export const EMPTY_EVENT_DETAILS: EventDetails = { brideName: '', groomName: '', celebrant: '', age: null, message: '' };

/* ---------- How one design shows them ---------- */
export const HEADLINES = ['eventName', 'couple', 'celebrant', 'none'] as const;
export type Headline = (typeof HEADLINES)[number];
/** 'theme' = the theme's color; 'main' and 'accent' = the event's own colors. */
const designColorSchema = z.union([z.enum(['theme', 'main', 'accent']), hexColorSchema]);
export type DesignColor = z.infer<typeof designColorSchema>;
/** 'beside' puts the logo in the details area, next to the words. */
export const LOGO_PLACES = ['beside', ...THEME_ANCHORS] as const;
export const MAX_NUDGE_MM = 40;
const nudge = z.number().int().min(-MAX_NUDGE_MM).max(MAX_NUDGE_MM);

export const designOptionsSchema = z.object({
  headline: z.enum(HEADLINES),
  showAge: z.boolean(),
  showDate: z.boolean(),
  showVenue: z.boolean(),
  showMessage: z.boolean(),
  /** null = the theme's font. */
  fontFamily: z.enum(TEMPLATE_FONTS).nullable(),
  textSizePct: z.number().int().min(40).max(200),
  textColor: designColorSchema,
  paperColor: designColorSchema,
  align: z.enum(['left', 'center', 'right']),
  /** Moves the words from the layout's details area. They always stay inside the safe margin. */
  moveRightMm: nudge,
  moveDownMm: nudge,
  logo: z.object({ show: z.boolean(), place: z.enum(LOGO_PLACES), sizePct: placementSchema.shape.sizePct }),
  useBackground: z.boolean(),
  useOverlay: z.boolean(),
  useDecoration: z.boolean()
});
export type DesignOptions = z.infer<typeof designOptionsSchema>;

export const DEFAULT_DESIGN_OPTIONS: DesignOptions = {
  headline: 'eventName',
  showAge: false,
  showDate: true,
  showVenue: false,
  showMessage: false,
  fontFamily: null,
  textSizePct: 100,
  textColor: 'theme',
  paperColor: 'theme',
  align: 'center',
  moveRightMm: 0,
  moveDownMm: 0,
  logo: { show: false, place: 'beside', sizePct: 15 },
  useBackground: true,
  useOverlay: true,
  useDecoration: true
};

/** The theme as it was when the design was saved, so later theme changes or removal never alter an event by themselves. */
export const designLookSchema = z.object({
  name: z.string().max(60),
  style: themeStyleSchema,
  art: z.array(themeArtSchema).max(EVENT_LAYOUTS.length * 3 + 9),
  assetSizes: z.record(z.string(), z.object({ width: z.number(), height: z.number() }))
});
export type DesignLook = z.infer<typeof designLookSchema>;

export const eventDesignInputSchema = z.object({
  layoutId: z.string().refine((id) => EVENT_LAYOUTS.some((l) => l.id === id), 'Choose a layout'),
  themeId: idSchema.nullable(),
  look: designLookSchema.nullable(),
  options: designOptionsSchema,
  /** The finished layout, put together from the choices above and the event's details. */
  layout: layoutSchema,
  previewPng: z.string().max(8_000_000)
});
export type EventDesignInput = z.infer<typeof eventDesignInputSchema>;

/** One print design of one event. It is printed through its own private template, which no other event can use. */
export interface EventDesign extends Omit<EventDesignInput, 'layout' | 'previewPng'> {
  id: string;
  eventId: string;
  templateId: string;
  templateName: string;
  formatName: string;
  photoSlots: number;
  previewUrl: string | null;
  /** URLs of every image the design can use. */
  assetUrls: Record<string, string>;
  /** Changed by hand in the Template Editor after it was made here; it is no longer updated by itself. */
  editedByHand: boolean;
}
