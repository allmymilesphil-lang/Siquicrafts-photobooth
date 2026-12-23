import type { KioskConfig } from '@shared/schemas/booth';
import type { KioskPass } from '@shared/schemas/customerApp';
import type { Customization, PhotoCrop, PlacedSticker, StartedSession } from '@shared/schemas/session';
import type { PhotoLayer, TemplateLayout } from '@shared/schemas/template';
import { applyOwnDesign } from '@shared/render/ownDesign';
import type { Pan } from '@shared/render/geometry';
import { MAX_STICKERS, STAMP_ID, STICKERS } from '@shared/stickers';
import { defaultStamp, fitSticker } from '../../rendering/stickers';

type Permissions = StartedSession['template']['permissions'];

export const NO_CHOICES: Customization = {
  customerName: '',
  personalMessage: '',
  showDate: true,
  color: null,
  filter: 'original',
  stickers: [],
  own: null,
  arrangement: null,
  party: 'classic',
  crops: [],
  brightness: 0
};

/** What a guest starts with on a design. */
export function freshChoices(s: StartedSession, passportStamp: boolean): Customization {
  const p = s.template.permissions;
  return {
    ...NO_CHOICES,
    showDate: p.date !== 'hidden',
    color: p.colors === 'presets' ? (p.colorPresets[0] ?? null) : null,
    filter: p.defaultFilter,
    stickers: passportStamp ? [defaultStamp(s.template.layout)] : []
  };
}

/** Leaves out what this design does not print. The guest keeps it on screen, in case they go back to another design. */
export function forDesign(c: Customization, p: Permissions): Customization {
  return {
    ...c,
    customerName: p.customerName === 'editable' ? c.customerName : '',
    personalMessage: p.personalMessage === 'editable' ? c.personalMessage.slice(0, p.personalMessageMaxLength) : '',
    showDate: p.date === 'optional' ? c.showDate : p.date === 'always'
  };
}

/** The guest's choices moved to another design: stickers keep their place and relative size, photos keep their order. */
export function toDesign(c: Customization, from: StartedSession, to: StartedSession): Customization {
  const a = from.template.layout;
  const b = to.template.layout;
  const k = Math.min(b.widthPx, b.heightPx) / Math.min(a.widthPx, a.heightPx);
  const move = (s: PlacedSticker) =>
    s.id === STAMP_ID ? defaultStamp(b) : fitSticker({ ...s, x: (s.x / a.widthPx) * b.widthPx, y: (s.y / a.heightPx) * b.heightPx, size: s.size * k }, b);
  const used = c.arrangement ?? from.template.captureOrder.map((_, j) => j + 1);
  const rest = Array.from({ length: shotCount(to) }, (_, i) => i + 1).filter((n) => !used.includes(n));
  const p = to.template.permissions;
  const color = p.colors === 'presets' ? (p.colorPresets.find((x) => x.toLowerCase() === c.color?.toLowerCase()) ?? p.colorPresets[0] ?? null) : null;
  return { ...c, color, stickers: c.stickers.map(move), arrangement: [...used, ...rest].slice(0, to.template.captureOrder.length) };
}

/** The zoom and position of the photo in each photo spot. */
export function spotPans(s: StartedSession, arrangement: number[], crops: PhotoCrop[]): Map<number, Pan> {
  const m = new Map<number, Pan>();
  for (const [spot, photo] of slotPhotos(s, arrangement)) {
    const c = crops.find((x) => x.photo === photo);
    if (c) m.set(spot, c);
  }
  return m;
}

/** Width ÷ height of the spot photo `n` is taken for, or null when the design shows whole photos. */
export function spotShape(s: StartedSession, n: number): { ratio: number; round: boolean } | null {
  const spot = s.template.captureOrder[n - 1] ?? s.template.captureOrder[0];
  const l = s.template.layout.layers.find((x): x is PhotoLayer => x.type === 'photo' && x.captureIndex === spot);
  return !l || l.fit === 'contain' ? null : { ratio: l.w / l.h, round: l.mask === 'circle' };
}

/** A tall, narrow print, which guests know as a strip. */
export const isStrip = (l: TemplateLayout) => l.heightPx > l.widthPx * 2.2;

/** Applies a Session Pass design, keeping only what this design and this booth allow (the booth checks again on save). */
export function fromPass(pass: KioskPass, fresh: Customization, p: StartedSession['template']['permissions'], config: KioskConfig): Customization {
  const d = pass.design;
  const customKeys = new Set(config.stickerPacks.flatMap((pk) => pk.stickers.map((s) => s.key)));
  const builtIn = new Set(STICKERS.map((s) => s.id));
  let stamped = false;
  const stickers = d.stickers.filter((s) => {
    if (s.id === STAMP_ID) {
      if (!config.passportStamp || stamped) return false;
      return (stamped = true);
    }
    if (!config.stickersEnabled) return false;
    return builtIn.has(s.id) || customKeys.has(s.id);
  });
  const nonStamp = stickers.filter((s) => s.id !== STAMP_ID).slice(0, MAX_STICKERS);
  return {
    customerName: p.customerName === 'editable' ? d.customerName.slice(0, 40) : '',
    personalMessage: p.personalMessage === 'editable' ? d.personalMessage.slice(0, p.personalMessageMaxLength) : '',
    showDate: p.date === 'optional' ? d.showDate : fresh.showDate,
    color: p.colors === 'presets' && d.color && p.colorPresets.some((c) => c.toLowerCase() === d.color!.toLowerCase()) ? d.color : fresh.color,
    filter: p.filters.includes(d.filter) ? d.filter : fresh.filter,
    stickers: [...stickers.filter((s) => s.id === STAMP_ID), ...nonStamp],
    own: d.own ?? null,
    arrangement: null,
    party: 'classic',
    crops: [],
    brightness: 0
  };
}

/** Photos the camera takes: the booth's setting, but never fewer than the design's photo spots. */
export function shotCount(s: StartedSession): number {
  return Math.min(8, Math.max(s.template.captureOrder.length, s.config.shotsToTake ?? s.template.captureOrder.length));
}

/** Photo spot (capture index of the design) → photo number, from the guest's arrangement. */
export function slotPhotos(s: StartedSession, arrangement: number[]): Map<number, number> {
  const m = new Map<number, number>();
  s.template.captureOrder.forEach((spot, j) => m.set(spot, arrangement[j] ?? j + 1));
  return m;
}

/** The photo spot (capture index) under a point in template pixels, or null. Topmost layer wins. */
export function spotAt(layout: TemplateLayout, x: number, y: number): number | null {
  const photos = layout.layers.filter((l): l is PhotoLayer => l.type === 'photo' && l.visible !== false);
  for (let i = photos.length - 1; i >= 0; i--) {
    const l = photos[i]!;
    if (x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) return l.captureIndex;
  }
  return null;
}

/** Reads a saved photo back into a canvas, at full size. Not cached: guest photos must not stay in memory. */
export function photoFromUrl(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      resolve(c);
    };
    img.onerror = () => reject(new Error('Could not read the saved photo'));
    img.src = url;
  });
}

/** A guest's own design from the app: same photo slots, their background, frames and text. Name, message, date and
 *  color belong to the original artwork, so they are not offered. */
export function withOwnDesign(s: StartedSession, own: Customization['own']): StartedSession {
  if (!own) return s;
  return {
    ...s,
    template: {
      ...s.template,
      layout: applyOwnDesign(s.template.layout, own),
      permissions: { ...s.template.permissions, customerName: 'hidden', personalMessage: 'hidden', date: 'hidden', colors: 'locked' }
    }
  };
}

/** Scales a capture down for the on-screen preview (full-size photos are used for the print). */
export function previewCopy(src: HTMLCanvasElement, maxSide = 900): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  if (k === 1) return src;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
