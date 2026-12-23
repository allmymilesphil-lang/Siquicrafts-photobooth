import type { PlacedSticker } from '@shared/schemas/session';
import type { TemplateLayout } from '@shared/schemas/template';
import { STAMP_ID, STICKERS, stickerDataUrl } from '@shared/stickers';
import { BUSINESS_TIME_ZONE } from '@shared/util/time';
import { loadImage } from './renderTemplate';

/**
 * Draws the guest's island stickers and passport stamp on top of a rendered template.
 * Positions are in template pixels (trim box), the same units as template layers, so the
 * on-screen preview and the full-size print place them identically.
 */
export type StickerImages = Map<string, HTMLImageElement>;

export async function loadStickerImages(extra: { key: string; url: string }[] = []): Promise<StickerImages> {
  const out: StickerImages = new Map();
  // Fonts used by the passport stamp.
  await Promise.all(['400 20px "Bebas Neue"', '700 20px "Plus Jakarta Sans Variable"'].map((f) => document.fonts.load(f).catch(() => [])));
  await Promise.all(
    STICKERS.map(async (s) => {
      try {
        out.set(s.id, await loadImage(stickerDataUrl(s)));
      } catch {
        // A sticker that fails to load is skipped; the rest still work.
      }
    })
  );
  await Promise.all(
    extra.map(async (s) => {
      try {
        out.set(s.key, await loadImage(s.url));
      } catch {
        // Skipped, as above.
      }
    })
  );
  return out;
}

export interface StampInfo {
  place: string;
  date: Date;
}

export interface StickerDrawOptions {
  scale: number;
  includeBleed: boolean;
  images: StickerImages;
  stamp: StampInfo;
  /** Index of a sticker to outline (on-screen selection only). */
  selected?: number | null;
  /** On screen only: draw from ready-made pictures, so moving a sticker stays quick. Prints draw the original artwork. */
  quick?: boolean;
}

const QUICK_SIDES = [128, 256, 512, 1024];
const quickCopies = new WeakMap<HTMLImageElement, Map<number, HTMLCanvasElement>>();

/** A sticker drawn once at the next size up from `px` (its longest side on screen). Drawing the SVG again for every finger movement is slow. */
function quickCopy(img: HTMLImageElement, px: number): HTMLImageElement | HTMLCanvasElement {
  const side = QUICK_SIDES.find((q) => q >= px);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!side || !w || !h) return img;
  let copies = quickCopies.get(img);
  if (!copies) quickCopies.set(img, (copies = new Map()));
  let c = copies.get(side);
  if (!c) {
    const k = side / Math.max(w, h);
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    copies.set(side, c);
  }
  return c;
}

const STAMP_INK = '#1F4E79';
/** On-screen radius of the resize/turn handle, in CSS pixels (scale converts to template px). */
const HANDLE_PX = 16;

/** True when a point (template px) is on the selected sticker's corner handle. `scale` = CSS px per template px. */
export function hitHandle(s: PlacedSticker, x: number, y: number, scale: number): boolean {
  const a = (s.rotation * Math.PI) / 180;
  const h = s.size / 2 + 6 / scale;
  const hx = s.x + h * Math.cos(a) - h * Math.sin(a);
  const hy = s.y + h * Math.sin(a) + h * Math.cos(a);
  // Generous touch target (about 30 px) around the 16 px dot.
  return Math.hypot(x - hx, y - hy) <= 30 / scale;
}

/** Keeps a sticker within sensible size limits and a tidy rotation range. */
export function fitSticker(s: PlacedSticker, layout: TemplateLayout): PlacedSticker {
  const side = Math.min(layout.widthPx, layout.heightPx);
  const size = Math.round(Math.max(Math.max(24, side * 0.06), Math.min(side * 1.2, s.size)));
  let r = s.rotation % 360;
  if (r > 180) r -= 360;
  if (r < -180) r += 360;
  return { ...s, x: Math.round(s.x), y: Math.round(s.y), size, rotation: Math.round(r * 10) / 10 };
}

export function stampDateText(d: Date): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: BUSINESS_TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric' }).format(d).toUpperCase();
}

/** Passport-style entry stamp: double ring, "SIQUIJOR · PH" arc-free layout, place and date. Size = diameter. */
export function drawStamp(ctx: CanvasRenderingContext2D, size: number, info: StampInfo) {
  const r = size / 2;
  ctx.save();
  ctx.globalAlpha = 0.86;
  ctx.strokeStyle = STAMP_INK;
  ctx.fillStyle = STAMP_INK;
  ctx.lineWidth = size * 0.035;
  ctx.beginPath();
  ctx.arc(0, 0, r - ctx.lineWidth / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = size * 0.015;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Top label
  ctx.font = `700 ${size * 0.1}px "Plus Jakarta Sans Variable", sans-serif`;
  ctx.fillText('ARRIVED', 0, -r * 0.5);
  // Place name, shrunk to fit the band
  const band = r * 1.5;
  let fs = size * 0.15;
  ctx.font = `400 ${fs}px "Bebas Neue", sans-serif`;
  const place = info.place.toUpperCase();
  const w = ctx.measureText(place).width;
  if (w > band) {
    fs = fs * (band / w);
    ctx.font = `400 ${fs}px "Bebas Neue", sans-serif`;
  }
  // Band lines around the place name
  ctx.fillRect(-band / 2, -r * 0.27, band, size * 0.012);
  ctx.fillRect(-band / 2, r * 0.2, band, size * 0.012);
  ctx.fillText(place, 0, -r * 0.03);
  // Date
  ctx.font = `700 ${size * 0.085}px "Plus Jakarta Sans Variable", sans-serif`;
  ctx.fillText(stampDateText(info.date), 0, r * 0.42);
  // Little stars on the sides
  ctx.font = `700 ${size * 0.08}px sans-serif`;
  ctx.fillText('★', -r * 0.62, -r * 0.03);
  ctx.fillText('★', r * 0.62, -r * 0.03);
  ctx.restore();
}

export function drawStickers(ctx: CanvasRenderingContext2D, layout: TemplateLayout, stickers: PlacedSticker[], opts: StickerDrawOptions) {
  if (stickers.length === 0) return;
  const b = opts.includeBleed ? layout.bleedPx : 0;
  ctx.save();
  ctx.setTransform(opts.scale, 0, 0, opts.scale, 0, 0);
  ctx.translate(b, b);
  if (!opts.includeBleed) {
    ctx.beginPath();
    ctx.rect(0, 0, layout.widthPx, layout.heightPx);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = 'high';
  stickers.forEach((s, i) => {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate((s.rotation * Math.PI) / 180);
    if (s.id === STAMP_ID) drawStamp(ctx, s.size, opts.stamp);
    else {
      const img = opts.images.get(s.id);
      if (img) {
        // Uploaded stickers may not be square: fit inside the size box, keeping their shape.
        const k = s.size / Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
        const w = (img.naturalWidth || s.size) * k;
        const h = (img.naturalHeight || s.size) * k;
        ctx.drawImage(opts.quick ? quickCopy(img, s.size * opts.scale) : img, -w / 2, -h / 2, w, h);
      }
    }
    if (opts.selected === i) {
      // Resize/turn handle on the bottom-right corner.
      const h = s.size / 2 + 6 / opts.scale;
      ctx.save();
      ctx.beginPath();
      ctx.arc(h, h, HANDLE_PX / opts.scale, 0, Math.PI * 2);
      ctx.fillStyle = '#E8336D';
      ctx.fill();
      ctx.lineWidth = 3 / opts.scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.beginPath();
      const k = (HANDLE_PX * 0.45) / opts.scale;
      ctx.moveTo(h - k, h - k);
      ctx.lineTo(h + k, h + k);
      ctx.moveTo(h + k, h + k - k * 0.9);
      ctx.lineTo(h + k, h + k);
      ctx.lineTo(h + k - k * 0.9, h + k);
      ctx.moveTo(h - k, h - k + k * 0.9);
      ctx.lineTo(h - k, h - k);
      ctx.lineTo(h - k + k * 0.9, h - k);
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([12 / opts.scale, 8 / opts.scale]);
      ctx.lineWidth = 3 / opts.scale;
      ctx.strokeStyle = '#ffffff';
      ctx.strokeRect(-s.size / 2 - 6 / opts.scale, -s.size / 2 - 6 / opts.scale, s.size + 12 / opts.scale, s.size + 12 / opts.scale);
      ctx.strokeStyle = '#E8336D';
      ctx.lineDashOffset = 10 / opts.scale;
      ctx.strokeRect(-s.size / 2 - 6 / opts.scale, -s.size / 2 - 6 / opts.scale, s.size + 12 / opts.scale, s.size + 12 / opts.scale);
    }
    ctx.restore();
  });
  ctx.restore();
}

/** Topmost sticker under a point (template px), or -1. Uses a rotation-aware square hit box. */
export function hitSticker(stickers: PlacedSticker[], x: number, y: number): number {
  for (let i = stickers.length - 1; i >= 0; i--) {
    const s = stickers[i]!;
    const a = (-s.rotation * Math.PI) / 180;
    const dx = x - s.x;
    const dy = y - s.y;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) <= s.size / 2 && Math.abs(ly) <= s.size / 2) return i;
  }
  return -1;
}

/** Where the passport stamp starts: bottom-right corner of the lowest photo, tilted like a real stamp. */
export function defaultStamp(layout: TemplateLayout): PlacedSticker {
  const size = Math.round(Math.min(layout.widthPx, layout.heightPx) * 0.4);
  const photos = layout.layers.filter((l) => l.type === 'photo');
  const last = photos.sort((a, c) => a.y + a.h - (c.y + c.h)).at(-1);
  // Keep the whole stamp inside the trim with a small margin, so printers that scale to fit don't cut it.
  const margin = Math.round(Math.min(layout.widthPx, layout.heightPx) * 0.06);
  const clampX = (v: number) => Math.min(layout.widthPx - size / 2 - margin, Math.max(size / 2 + margin, v));
  const clampY = (v: number) => Math.min(layout.heightPx - size / 2 - margin, Math.max(size / 2 + margin, v));
  const x = clampX(last ? last.x + last.w - size * 0.45 : layout.widthPx);
  const y = clampY(last ? last.y + last.h - size * 0.35 : layout.heightPx);
  return { id: STAMP_ID, x: Math.round(x), y: Math.round(y), size, rotation: -12 };
}
