import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS, fitEventBox, type EventLayout } from '@shared/eventLayouts';
import type { PrintFormat } from '@shared/schemas/printFormat';
import { formatPixels } from '@shared/schemas/printFormat';
import { LAYOUT_SCHEMA_ID, type Layer, type PhotoLayer, type ShapeLayer, type TemplateLayout, type TextLayer } from '@shared/schemas/template';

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
  /** Only for print sizes of exactly this finished size (mm), e.g. the Pocket Memories sizes. */
  sizeMm?: [number, number];
  orientation: Orientation;
  /** Event Photo Booth layouts are listed under this heading; their templates start as event-only. */
  eventGroup?: string;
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

function shape(name: string, x: number, y: number, w: number, h: number, fill: string, ellipse = false): ShapeLayer {
  return { ...base, id: newLayerId('shape'), name, type: 'shape', shape: ellipse ? 'ellipse' : 'rect', x, y, w, h, fill, cornerRadius: ellipse ? 0 : Math.round(h / 2), usesCustomerColor: false };
}

/** Simple play controls and a progress line (generic shapes; no music app's look). Text layers name them. */
function player(x: number, y: number, w: number, unit: number): Layer[] {
  const bar = Math.max(3, Math.round(unit * 0.12));
  const r = Math.round(unit * 0.55);
  return [
    shape('Progress line', x, y, w, bar, '#C9D6DC'),
    shape('Progress', x, y, Math.round(w * 0.38), bar, '#EC3F7C'),
    shape('Play button', Math.round(x + w / 2 - r), Math.round(y + unit * 0.6), r * 2, r * 2, '#EC3F7C', true)
  ];
}

const POCKET_MINI: [number, number] = [24, 72];
const POCKET_CARD: [number, number] = [48, 72];

/** Pocket Memories mini strip with 1 to 4 photos and a small footer (same layouts as the customer app). */
function pocketMini(n: number): Starter {
  return {
    id: `pocket-${n}`,
    name: `Mini strip · ${n} photo${n > 1 ? 's' : ''}`,
    description: `Pocket Memories mini strip with ${n} photo${n > 1 ? 's' : ''} and a small footer`,
    kinds: ['strip'],
    sizeMm: POCKET_MINI,
    orientation: 'portrait',
    build: (W, H, safe) => {
      const footer = Math.round(H * 0.15);
      return [
        ...column(n, W, H, safe, footer),
        text('Title', 'static', 'Siquijor', safe, H - footer, W - 2 * safe, Math.round(footer * 0.55), Math.round(W * 0.12), { fontFamily: 'Dancing Script Variable', fontWeight: 700, color: '#00756A' }),
        text('Date', 'date', '', safe, H - Math.round(footer * 0.45), W - 2 * safe, Math.round(footer * 0.3), Math.round(W * 0.05), { fontWeight: 600, letterSpacing: 1 })
      ];
    }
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

/** An Event Photo Booth layout as a starting layout: photo spots, plus the event name and date in the details area. */
function eventStarter(e: EventLayout): Starter {
  const g = EVENT_LAYOUT_GROUPS[e.group];
  return {
    id: e.id,
    name: e.name,
    description: e.description,
    kinds: ['strip', 'photo'],
    sizeMm: g.sizeMm,
    orientation: e.group === 'landscape' ? 'landscape' : 'portrait',
    eventGroup: g.label,
    build: (W, H, safe) => {
      const [x, y, w, h] = fitEventBox(e.group, e.details, W, H, safe);
      // A tall details panel keeps its upper half free for a logo or decoration.
      const panel = h > w;
      const top = panel ? y + Math.round(h * 0.5) : y;
      const nameH = Math.round((panel ? h * 0.3 : h * 0.62));
      const dateH = Math.round((panel ? h * 0.08 : h * 0.3));
      const nameSize = Math.round(panel ? w * 0.13 : e.group === 'strip' ? nameH * 0.4 : nameH * 0.7);
      return [
        ...e.photos.map((b, i) => photo(i + 1, ...fitEventBox(e.group, b, W, H, safe))),
        text('Event name', 'eventName', 'Event name', x, top, w, nameH, nameSize, { fontFamily: 'Fraunces Variable' }),
        text('Date', 'date', '', x, top + nameH, w, dateH, Math.round(panel ? w * 0.06 : dateH * 0.7), { letterSpacing: 2, color: '#51607A' })
      ];
    }
  };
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
  pocketMini(1),
  pocketMini(2),
  pocketMini(3),
  pocketMini(4),
  {
    id: 'pocket-music',
    name: 'Music mini strip',
    description: 'Playlist Edition: 3 photos, song title, artist and play controls',
    kinds: ['strip'],
    sizeMm: POCKET_MINI,
    orientation: 'portrait',
    build: (W, H, safe) => {
      const footer = Math.round(H * 0.3);
      const pad = Math.max(safe, Math.round(W * 0.06));
      const top = H - footer;
      return [
        ...column(3, W, H, safe, footer),
        text('Song title', 'static', 'Song title', pad, top + Math.round(footer * 0.04), W - 2 * pad, Math.round(footer * 0.2), Math.round(W * 0.085), { fontWeight: 800 }),
        text('Artist', 'static', 'Artist', pad, top + Math.round(footer * 0.24), W - 2 * pad, Math.round(footer * 0.14), Math.round(W * 0.06), { color: '#51607A' }),
        ...player(pad, top + Math.round(footer * 0.45), W - 2 * pad, Math.round(W * 0.12))
      ];
    }
  },
  {
    id: 'pocket-album',
    name: 'Album card',
    description: 'Playlist Edition: one big photo, album title, song and artist',
    kinds: ['photo'],
    sizeMm: POCKET_CARD,
    orientation: 'portrait',
    build: (W, H, safe) => {
      const pad = Math.max(safe, Math.round(W * 0.05));
      const side = W - 2 * pad;
      const y = pad + side + Math.round(H * 0.02);
      const left = { align: 'left' as const };
      return [
        photo(1, pad, pad, side, side),
        text('Label', 'static', 'ALBUM', pad, y, side, Math.round(H * 0.03), Math.round(W * 0.03), { ...left, letterSpacing: 4, color: '#51607A' }),
        text('Album title', 'static', 'Album title', pad, y + Math.round(H * 0.035), side, Math.round(H * 0.06), Math.round(W * 0.075), { ...left, fontWeight: 800 }),
        text('Song and artist', 'static', 'Song title · Artist', pad, y + Math.round(H * 0.1), side, Math.round(H * 0.04), Math.round(W * 0.042), { ...left, color: '#51607A' }),
        text('Date', 'date', '', pad, y + Math.round(H * 0.145), side, Math.round(H * 0.03), Math.round(W * 0.03), { ...left, letterSpacing: 1, color: '#51607A' }),
        ...player(pad, y + Math.round(H * 0.2), side, Math.round(W * 0.06))
      ];
    }
  },
  {
    id: 'pocket-mixtape',
    name: 'Mixtape card',
    description: 'Playlist Edition: cover photo, playlist title and 3 songs',
    kinds: ['photo'],
    sizeMm: POCKET_CARD,
    orientation: 'portrait',
    build: (W, H, safe) => {
      const pad = Math.max(safe, Math.round(W * 0.05));
      const side = W - 2 * pad;
      const coverH = Math.round(H * 0.42);
      const y = pad + coverH + Math.round(H * 0.02);
      const left = { align: 'left' as const };
      const row = Math.round(H * 0.075);
      const songs: Layer[] = [1, 2, 3].flatMap((n) => [
        text(`Song ${n}`, 'static', `${n}  Song title`, pad, y + Math.round(H * 0.1) + (n - 1) * row, side, Math.round(row * 0.5), Math.round(W * 0.042), { ...left, fontWeight: 700 }),
        text(`Artist ${n}`, 'static', '    Artist', pad, y + Math.round(H * 0.1) + (n - 1) * row + Math.round(row * 0.5), side, Math.round(row * 0.4), Math.round(W * 0.032), { ...left, color: '#51607A' })
      ]);
      return [
        photo(1, pad, pad, side, coverH),
        text('Label', 'static', 'PLAYLIST', pad, y, side, Math.round(H * 0.03), Math.round(W * 0.03), { ...left, letterSpacing: 4, color: '#51607A' }),
        text('Playlist title', 'static', 'Playlist title', pad, y + Math.round(H * 0.035), side, Math.round(H * 0.06), Math.round(W * 0.07), { ...left, fontWeight: 800 }),
        ...songs,
        ...player(pad, H - pad - Math.round(W * 0.14), side, Math.round(W * 0.06))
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
  },
  ...EVENT_LAYOUTS.map(eventStarter)
];

export function startersFor(format: PrintFormat): Starter[] {
  const fits = (s: Starter) => !s.sizeMm || (Math.abs(format.widthMm - s.sizeMm[0]) < 0.5 && Math.abs(format.heightMm - s.sizeMm[1]) < 0.5);
  const pocket = (s: Starter) => !!s.sizeMm && !s.eventGroup;
  const list = STARTERS.filter((s) => s.kinds.includes(format.kind) && fits(s));
  // A Pocket Memories size shows its own layouts first.
  return [...list.filter(pocket), ...list.filter((s) => !pocket(s))];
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
