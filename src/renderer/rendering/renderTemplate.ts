import type { Layer, PhotoLayer, TemplateLayout, TextLayer } from '@shared/schemas/template';
import { fitFontSize, fitRect, panRect, wrapText, type Pan } from '@shared/render/geometry';
import { BUSINESS_TIME_ZONE } from '@shared/util/time';

/**
 * The one drawing engine for templates. The editor canvas, previews, thumbnails and the
 * high-resolution print export all call `drawLayout`, so what the admin sees is what prints.
 */
export type Drawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface RenderValues {
  customerName?: string;
  personalMessage?: string;
  /** Show or hide date text (for templates where the date is optional). */
  showDate?: boolean;
  date?: Date;
  eventName?: string;
  customerColor?: string | null;
}

export interface RenderOptions {
  /** Output pixels per template pixel. 1 = full print resolution. */
  scale: number;
  /** Include the bleed area around the trim box (print files) or not (screen previews). */
  includeBleed: boolean;
  images: Map<string, Drawable>;
  photos?: Map<number, Drawable>;
  /** How the guest zoomed and moved the photo in each spot. */
  pans?: Map<number, Pan>;
  values?: RenderValues;
  /** Draw "Photo N" labels inside empty photo slots. */
  labelPlaceholders?: boolean;
}

export function canvasSize(layout: TemplateLayout, opts: Pick<RenderOptions, 'scale' | 'includeBleed'>) {
  const b = opts.includeBleed ? layout.bleedPx : 0;
  return { width: Math.round((layout.widthPx + 2 * b) * opts.scale), height: Math.round((layout.heightPx + 2 * b) * opts.scale) };
}

export function fontString(l: Pick<TextLayer, 'italic' | 'fontWeight' | 'fontSize' | 'fontFamily'>, size = l.fontSize) {
  return `${l.italic ? 'italic ' : ''}${l.fontWeight} ${size}px "${l.fontFamily}"`;
}

export function resolveText(l: TextLayer, v: RenderValues = {}): string {
  switch (l.binding) {
    case 'customerName':
      return v.customerName ?? l.text;
    case 'personalMessage':
      return v.personalMessage ?? l.text;
    case 'eventName':
      return v.eventName ?? l.text;
    case 'date':
      if (v.showDate === false) return '';
      return new Intl.DateTimeFormat('en-PH', { timeZone: BUSINESS_TIME_ZONE, dateStyle: 'long' }).format(v.date ?? new Date());
    default:
      return l.text;
  }
}

function sizeOf(d: Drawable) {
  if (d instanceof HTMLImageElement) return { w: d.naturalWidth, h: d.naturalHeight };
  return { w: d.width, h: d.height };
}

function pathShape(ctx: CanvasRenderingContext2D, kind: 'rect' | 'rounded' | 'circle' | 'ellipse', w: number, h: number, r: number) {
  ctx.beginPath();
  if (kind === 'circle' || kind === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'rounded' && r > 0) ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(r, w / 2, h / 2));
  else ctx.rect(-w / 2, -h / 2, w, h);
}

function drawPhoto(ctx: CanvasRenderingContext2D, l: PhotoLayer, opts: RenderOptions) {
  const mask = l.mask === 'rect' && l.cornerRadius > 0 ? 'rounded' : l.mask;
  pathShape(ctx, mask, l.w, l.h, l.cornerRadius);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = l.placeholderColor;
  ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
  const photo = opts.photos?.get(l.captureIndex);
  if (photo) {
    const s = sizeOf(photo);
    const pan = opts.pans?.get(l.captureIndex);
    const whole = fitRect(s.w, s.h, -l.w / 2, -l.h / 2, l.w, l.h, l.fit);
    const r = pan ? panRect(whole, s.w, s.h, pan) : whole;
    ctx.drawImage(photo, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
  } else if (opts.labelPlaceholders) {
    const size = Math.max(14, Math.min(l.w, l.h) * 0.14);
    ctx.fillStyle = 'rgba(0, 38, 92, 0.45)';
    ctx.font = `700 ${size}px "Plus Jakarta Sans Variable", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Photo ${l.captureIndex}`, 0, 0);
  }
  ctx.restore();
}

/** The size a text layer is drawn at: its own size, or smaller when it must fit its box. */
function textSize(ctx: CanvasRenderingContext2D, l: TextLayer, text: string): number {
  if (!l.autoFit) return l.fontSize;
  return fitFontSize(text, l.fontSize, l.w, l.h, (s, size) => {
    ctx.font = fontString(l, size);
    return ctx.measureText(s).width;
  });
}

/** Smallest printed text of a layout, in points, to warn about words too small to read. Null when it has no text. */
export async function smallestTextPt(layout: TemplateLayout): Promise<number | null> {
  await ensureFonts(layout);
  const ctx = document.createElement('canvas').getContext('2d')!;
  const sizes = layout.layers.flatMap((l) => (l.type === 'text' && l.visible && resolveText(l) ? [textSize(ctx, l, resolveText(l))] : []));
  return sizes.length ? (Math.min(...sizes) / layout.dpi) * 72 : null;
}

function drawText(ctx: CanvasRenderingContext2D, l: TextLayer, opts: RenderOptions) {
  const text = resolveText(l, opts.values);
  if (!text) return;
  (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${l.letterSpacing}px`;
  const fontSize = textSize(ctx, l, text);
  ctx.font = fontString(l, fontSize);
  ctx.fillStyle = l.usesCustomerColor && opts.values?.customerColor ? opts.values.customerColor : l.color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = l.align;
  const lines = wrapText(text, l.w, (s) => ctx.measureText(s).width);
  const lineH = fontSize * 1.2;
  const x = l.align === 'left' ? -l.w / 2 : l.align === 'right' ? l.w / 2 : 0;
  const top = -((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, x, top + i * lineH));
  (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
}

function drawLayer(ctx: CanvasRenderingContext2D, l: Layer, opts: RenderOptions) {
  if (!l.visible) return;
  ctx.save();
  ctx.translate(l.x + l.w / 2, l.y + l.h / 2);
  if (l.rotation) ctx.rotate((l.rotation * Math.PI) / 180);
  ctx.globalAlpha = l.opacity;
  switch (l.type) {
    case 'photo':
      drawPhoto(ctx, l, opts);
      break;
    case 'image': {
      const img = opts.images.get(l.assetId);
      if (img) {
        const s = sizeOf(img);
        const r = fitRect(s.w, s.h, -l.w / 2, -l.h / 2, l.w, l.h, l.fit);
        ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
      } else {
        ctx.fillStyle = 'rgba(194, 38, 75, 0.15)';
        ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
      }
      break;
    }
    case 'text':
      drawText(ctx, l, opts);
      break;
    case 'shape':
      pathShape(ctx, l.shape === 'ellipse' ? 'ellipse' : 'rounded', l.w, l.h, l.cornerRadius);
      ctx.fillStyle = l.usesCustomerColor && opts.values?.customerColor ? opts.values.customerColor : l.fill;
      ctx.fill();
      break;
  }
  ctx.restore();
}

/** Built-in background patterns, sized from the print so they look the same on every paper size. */
function drawPattern(ctx: CanvasRenderingContext2D, layout: TemplateLayout, w: number, h: number) {
  const p = layout.backgroundPattern!;
  const u = Math.max(8, Math.min(layout.widthPx, layout.heightPx) / 10);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.fillStyle = p.color;
  ctx.strokeStyle = p.color;
  switch (p.kind) {
    case 'fade': {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, layout.background);
      g.addColorStop(1, p.color);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'dots': {
      const r = u * 0.16;
      for (let row = 0, y = u / 2; y < h + u; row++, y += u * 0.87) {
        for (let x = row % 2 ? u : u / 2; x < w + u; x += u) {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'stripes': {
      const d = w + h;
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-Math.PI / 4);
      for (let x = -d; x < d; x += u) ctx.fillRect(x, -d, u * 0.4, 2 * d);
      break;
    }
    case 'checks': {
      ctx.globalAlpha = 0.45;
      for (let x = 0; x < w; x += u) ctx.fillRect(x, 0, u / 2, h);
      for (let y = 0; y < h; y += u) ctx.fillRect(0, y, w, u / 2);
      break;
    }
    case 'waves': {
      ctx.lineWidth = u * 0.1;
      ctx.lineCap = 'round';
      const amp = u * 0.18;
      const len = u * 1.6;
      for (let y = u / 2; y < h + u; y += u * 0.75) {
        ctx.beginPath();
        for (let x = -len; x <= w + len; x += len / 16) {
          const yy = y + Math.sin((x / len) * Math.PI * 2) * amp;
          if (x === -len) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
}

/** Draws the whole layout onto a context that is already sized with `canvasSize`. */
export function drawLayout(ctx: CanvasRenderingContext2D, layout: TemplateLayout, opts: RenderOptions) {
  const b = opts.includeBleed ? layout.bleedPx : 0;
  ctx.save();
  ctx.setTransform(opts.scale, 0, 0, opts.scale, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = layout.background;
  ctx.fillRect(0, 0, layout.widthPx + 2 * b, layout.heightPx + 2 * b);
  if (layout.backgroundPattern) drawPattern(ctx, layout, layout.widthPx + 2 * b, layout.heightPx + 2 * b);
  ctx.translate(b, b);
  if (!opts.includeBleed) {
    ctx.beginPath();
    ctx.rect(0, 0, layout.widthPx, layout.heightPx);
    ctx.clip();
  }
  for (const l of layout.layers) drawLayer(ctx, l, opts);
  ctx.restore();
}

/* ---------- Loading ---------- */
const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(url: string): Promise<HTMLImageElement> {
  let p = imageCache.get(url);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => {
        imageCache.delete(url);
        reject(new Error(`Could not load ${url}`));
      };
      img.src = url;
    });
    imageCache.set(url, p);
  }
  return p;
}

export async function loadLayoutImages(layout: TemplateLayout, assetUrls: Record<string, string>): Promise<Map<string, Drawable>> {
  const map = new Map<string, Drawable>();
  await Promise.all(
    layout.layers
      .filter((l): l is Extract<Layer, { type: 'image' }> => l.type === 'image')
      .map(async (l) => {
        const url = assetUrls[l.assetId];
        if (url) map.set(l.assetId, await loadImage(url).catch(() => undefined as never));
      })
  );
  for (const [k, v] of map) if (!v) map.delete(k);
  return map;
}

export async function ensureFonts(layout: TemplateLayout) {
  const fonts = new Set<string>(['700 20px "Plus Jakarta Sans Variable"']);
  for (const l of layout.layers) if (l.type === 'text') fonts.add(fontString(l, 20));
  await Promise.all([...fonts].map((f) => document.fonts.load(f).catch(() => [])));
}

/** Renders to a PNG data URL. Used for the saved preview thumbnail and the full-resolution test print. */
export async function renderToPng(
  layout: TemplateLayout,
  assetUrls: Record<string, string>,
  opts: Omit<RenderOptions, 'images'> & { maxSide?: number }
): Promise<string> {
  await ensureFonts(layout);
  const images = await loadLayoutImages(layout, assetUrls);
  let scale = opts.scale;
  if (opts.maxSide) {
    const full = canvasSize(layout, { scale: 1, includeBleed: opts.includeBleed });
    scale = Math.min(scale, opts.maxSide / Math.max(full.width, full.height));
  }
  const size = canvasSize(layout, { scale, includeBleed: opts.includeBleed });
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  drawLayout(canvas.getContext('2d')!, layout, { ...opts, scale, images });
  return canvas.toDataURL('image/png');
}

/** Clearly-labelled sample photos for previews (no real customer photos). */
export function samplePhotos(count: number): Map<number, Drawable> {
  const palettes = [
    ['#FEC104', '#F7931E', '#EC3F7C'],
    ['#02C7D2', '#027EA7', '#00265C'],
    ['#76B802', '#03AE9E', '#027EA7'],
    ['#F7931E', '#EC3F7C', '#5B3F8C']
  ];
  const map = new Map<number, Drawable>();
  for (let i = 1; i <= count; i++) {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 900;
    const ctx = c.getContext('2d')!;
    const p = palettes[(i - 1) % palettes.length]!;
    const g = ctx.createLinearGradient(0, 0, 0, 900);
    g.addColorStop(0, p[0]!);
    g.addColorStop(0.6, p[1]!);
    g.addColorStop(1, p[2]!);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1200, 900);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(600, 380, 120, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(600, 860, 260, 300, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,38,92,0.55)';
    ctx.font = '700 64px "Plus Jakarta Sans Variable", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`SAMPLE ${i}`, 600, 120);
    map.set(i, c);
  }
  return map;
}

/** Draws a layout into a new canvas with already-loaded images (used by the kiosk for the final print). */
export function renderToCanvas(layout: TemplateLayout, opts: RenderOptions): HTMLCanvasElement {
  const size = canvasSize(layout, opts);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  drawLayout(canvas.getContext('2d')!, layout, opts);
  return canvas;
}
