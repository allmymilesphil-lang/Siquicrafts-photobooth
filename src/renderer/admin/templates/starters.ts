import type { PrintFormat } from '@shared/schemas/printFormat';
import { formatPixels } from '@shared/schemas/printFormat';
import { LAYOUT_SCHEMA_ID, type Layer, type PhotoLayer, type TemplateLayout, type TextLayer } from '@shared/schemas/template';

/**
 * Starter layouts: photo placeholder arrangements and simple text, sized from the print format.
 * They contain no artwork. Artwork is imported by the administrator.
 */
export type Orientation = 'portrait' | 'landscape';

export interface Starter {
  id: string;
  name: string;
  description: string;
  kinds: Array<PrintFormat['kind']>;
  orientation: Orientation;
  build: (W: number, H: number, safe: number) => Layer[];
}

let counter = 0;
export const newLayerId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

const base = { rotation: 0, opacity: 1, visible: true, locked: false };

export function photo(n: number, x: number, y: number, w: number, h: number): PhotoLayer {
  return { ...base, id: newLayerId('photo'), name: `Photo ${n}`, type: 'photo', captureIndex: n, x, y, w, h, mask: 'rect', cornerRadius: 0, fit: 'cover', placeholderColor: '#E3F6F3' };
}

export function text(name: string, binding: TextLayer['binding'], content: string, x: number, y: number, w: number, h: number, size: number, extra: Partial<TextLayer> = {}): TextLayer {
  return {
    ...base,
    id: newLayerId('text'),
    name,
    type: 'text',
    binding,
    text: content,
    x,
    y,
    w,
    h,
    fontFamily: 'Plus Jakarta Sans Variable',
    fontSize: size,
    fontWeight: 600,
    italic: false,
    color: '#00265C',
    align: 'center',
    letterSpacing: 0,
    usesCustomerColor: false,
    ...extra
  };
}

function column(count: number, W: number, H: number, safe: number, footer: number): Layer[] {
  const gap = Math.round(W * 0.05);
  const pad = Math.max(safe, gap);
  const w = W - 2 * pad;
  const h = Math.round((H - footer - pad - gap * (count - 1) - pad) / count);
  const layers: Layer[] = [];
  for (let i = 0; i < count; i++) layers.push(photo(i + 1, pad, pad + i * (h + gap), w, h));
  return layers;
}

export const STARTERS: Starter[] = [
  {
    id: 'strip-3',
    name: '3 photos',
    description: 'Classic strip with three photos and a footer',
    kinds: ['strip'],
    orientation: 'portrait',
    build: (W, H, safe) => {
      const footer = Math.round(H * 0.16);
      return [
        ...column(3, W, H, safe, footer),
        text('Title', 'static', 'Siquijor', safe, H - footer, W - 2 * safe, Math.round(footer * 0.55), Math.round(W * 0.12), { fontFamily: 'Dancing Script Variable', fontWeight: 700, color: '#00756A' }),
        text('Date', 'date', '', safe, H - Math.round(footer * 0.45), W - 2 * safe, Math.round(footer * 0.3), Math.round(W * 0.05), { fontWeight: 600, letterSpacing: 2 })
      ];
    }
  },
  {
    id: 'strip-4',
    name: '4 photos',
    description: 'Four photos with a small footer',
    kinds: ['strip'],
    orientation: 'portrait',
    build: (W, H, safe) => {
      const footer = Math.round(H * 0.11);
      return [
        ...column(4, W, H, safe, footer),
        text('Title', 'static', 'Siquijor', safe, H - footer, W - 2 * safe, Math.round(footer * 0.6), Math.round(W * 0.1), { fontFamily: 'Dancing Script Variable', fontWeight: 700, color: '#00756A' }),
        text('Date', 'date', '', safe, H - Math.round(footer * 0.42), W - 2 * safe, Math.round(footer * 0.3), Math.round(W * 0.045), { letterSpacing: 2 })
      ];
    }
  },
  {
    id: '4r-single',
    name: 'Single photo',
    description: 'One large photo with a caption',
    kinds: ['photo', 'postcard', 'square', 'custom', 'badge', 'magnet'],
    orientation: 'portrait',
    build: (W, H, safe) => {
      const pad = Math.max(safe, Math.round(W * 0.06));
      const footer = Math.round(H * 0.17);
      return [
        photo(1, pad, pad, W - 2 * pad, H - footer - pad * 1.5),
        text('Title', 'static', 'Greetings from Siquijor', pad, H - footer, W - 2 * pad, Math.round(footer * 0.5), Math.round(W * 0.075), { fontFamily: 'Fraunces Variable', fontWeight: 600 }),
        text('Date', 'date', '', pad, H - Math.round(footer * 0.45), W - 2 * pad, Math.round(footer * 0.3), Math.round(W * 0.035), { letterSpacing: 2, color: '#51607A' })
      ];
    }
  },
  {
    id: '4r-grid',
    name: '2 × 2 grid',
    description: 'Four photos in a grid with a caption',
    kinds: ['photo', 'postcard', 'square', 'custom'],
    orientation: 'portrait',
    build: (W, H, safe) => {
      const pad = Math.max(safe, Math.round(W * 0.05));
      const gap = Math.round(W * 0.03);
      const footer = Math.round(H * 0.15);
      const w = Math.round((W - 2 * pad - gap) / 2);
      const h = Math.round((H - footer - pad - gap) / 2 - pad / 2);
      return [
        photo(1, pad, pad, w, h),
        photo(2, pad + w + gap, pad, w, h),
        photo(3, pad, pad + h + gap, w, h),
        photo(4, pad + w + gap, pad + h + gap, w, h),
        text('Title', 'static', 'Siquijor', pad, H - footer, W - 2 * pad, Math.round(footer * 0.55), Math.round(W * 0.09), { fontFamily: 'Dancing Script Variable', fontWeight: 700, color: '#00756A' }),
        text('Date', 'date', '', pad, H - Math.round(footer * 0.42), W - 2 * pad, Math.round(footer * 0.3), Math.round(W * 0.033), { letterSpacing: 2 })
      ];
    }
  },
  {
    id: '4r-landscape-2',
    name: '2 side by side',
    description: 'Landscape, two photos and a caption',
    kinds: ['photo', 'postcard', 'custom'],
    orientation: 'landscape',
    build: (W, H, safe) => {
      const pad = Math.max(safe, Math.round(H * 0.06));
      const gap = Math.round(W * 0.025);
      const footer = Math.round(H * 0.2);
      const w = Math.round((W - 2 * pad - gap) / 2);
      return [
        photo(1, pad, pad, w, H - footer - pad),
        photo(2, pad + w + gap, pad, w, H - footer - pad),
        text('Title', 'static', 'Island memories', pad, H - footer, W - 2 * pad, Math.round(footer * 0.55), Math.round(H * 0.075), { fontFamily: 'Fraunces Variable' }),
        text('Date', 'date', '', pad, H - Math.round(footer * 0.42), W - 2 * pad, Math.round(footer * 0.3), Math.round(H * 0.035), { letterSpacing: 2 })
      ];
    }
  },
  {
    id: 'blank',
    name: 'Blank',
    description: 'Start from an empty canvas',
    kinds: ['strip', 'photo', 'postcard', 'square', 'custom', 'badge', 'magnet'],
    orientation: 'portrait',
    build: () => []
  }
];

export function startersFor(format: PrintFormat): Starter[] {
  return STARTERS.filter((s) => s.kinds.includes(format.kind));
}

/** Canvas dimensions for a format in an orientation. */
export function canvasFor(format: PrintFormat, orientation: Orientation) {
  const px = formatPixels(format);
  const [widthPx, heightPx] = orientation === 'portrait' ? [px.widthPx, px.heightPx] : [px.heightPx, px.widthPx];
  return { widthPx, heightPx, dpi: format.dpi, bleedPx: px.bleedPx, safePx: px.safePx };
}

export function buildLayout(format: PrintFormat, starter: Starter, orientation: Orientation = starter.orientation): TemplateLayout {
  const c = canvasFor(format, orientation);
  return { schema: LAYOUT_SCHEMA_ID, orientation, ...c, background: '#FFF9F0', layers: starter.build(c.widthPx, c.heightPx, c.safePx) };
}

/** Re-fits an existing layout onto another format/orientation by scaling every layer proportionally. */
export function refitLayout(layout: TemplateLayout, format: PrintFormat, orientation: Orientation): TemplateLayout {
  const c = canvasFor(format, orientation);
  const sx = c.widthPx / layout.widthPx;
  const sy = c.heightPx / layout.heightPx;
  const s = Math.min(sx, sy);
  return {
    ...layout,
    orientation,
    ...c,
    layers: layout.layers.map((l) => {
      const scaled = { ...l, x: Math.round(l.x * sx), y: Math.round(l.y * sy), w: Math.round(l.w * sx), h: Math.round(l.h * sy) };
      if (scaled.type === 'text') return { ...scaled, fontSize: Math.max(6, Math.round(scaled.fontSize * s)) };
      return scaled;
    })
  };
}
