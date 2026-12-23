import type { TemplateLayout } from './schemas/template';

/**
 * Event Photo Booth layouts: only where the photos go and where the event's details go. No artwork, colors or words,
 * so one background or theme can be used with any of them. Boxes are [x, y, w, h] in pixels of the 300 dpi canvas.
 * Photos are numbered in the order they are taken, so the number of photo boxes is the number of captures.
 */
export type Box = readonly [x: number, y: number, w: number, h: number];
export type EventLayoutGroup = 'landscape' | 'portrait' | 'strip';

export interface EventLayout {
  id: string;
  name: string;
  description: string;
  group: EventLayoutGroup;
  photos: Box[];
  /** Reserved for names, date, logo, decorations or a message. */
  details: Box;
}

/** Print size (portrait, mm) and canvas (px) of each group. 4R Landscape is the 4R print size turned on its side. */
export const EVENT_LAYOUT_GROUPS: Record<EventLayoutGroup, { label: string; sizeMm: [number, number]; canvas: [number, number]; margin: number }> = {
  landscape: { label: '4R Landscape', sizeMm: [101.6, 152.4], canvas: [1800, 1200], margin: 48 },
  portrait: { label: '4R Portrait', sizeMm: [101.6, 152.4], canvas: [1200, 1800], margin: 48 },
  strip: { label: 'Classic Photo Strip', sizeMm: [50.8, 152.4], canvas: [600, 1800], margin: 40 }
};

const grid = (x: number, y: number, cols: number, rows: number, w: number, h: number, gap = 24): Box[] =>
  Array.from({ length: cols * rows }, (_, i): Box => [x + (i % cols) * (w + gap), y + Math.floor(i / cols) * (h + gap), w, h]);

/** Details band across the bottom margin, `h` tall. */
const band = (group: EventLayoutGroup, h: number): Box => {
  const { canvas: [W, H], margin: m } = EVENT_LAYOUT_GROUPS[group];
  return [m, H - m - h, W - 2 * m, h];
};

const L = (id: string, name: string, description: string, photos: Box[], details: Box): EventLayout => ({ id: `event-landscape-${id}`, name, description, group: 'landscape', photos, details });
const P = (id: string, name: string, description: string, photos: Box[], h: number): EventLayout => ({ id: `event-portrait-${id}`, name, description, group: 'portrait', photos, details: band('portrait', h) });
const S = (id: string, name: string, description: string, photos: Box[], h: number): EventLayout => ({ id: `event-strip-${id}`, name, description, group: 'strip', photos, details: band('strip', h) });

export const EVENT_LAYOUTS: EventLayout[] = [
  L('single', 'Single Portrait', 'One large landscape photo', grid(48, 48, 1, 1, 1704, 960), band('landscape', 120)),
  L('double', 'Double Memories', 'Two side by side', grid(48, 48, 2, 1, 840, 900), band('landscape', 180)),
  L('triple', 'Triple Moments', 'Three side by side', grid(48, 48, 3, 1, 552, 900), band('landscape', 180)),
  L('four', 'Four Memories', 'Four in a 2 × 2 grid', grid(48, 48, 2, 2, 840, 468), band('landscape', 120)),
  L('hero-2', 'Hero + Two', 'One large, two stacked on the right', [[48, 48, 1120, 960], ...grid(1192, 48, 1, 2, 560, 468)], band('landscape', 120)),
  L('hero-3', 'Hero + Three', 'One large, three stacked on the right', [[48, 48, 1120, 960], ...grid(1192, 48, 1, 3, 560, 304)], band('landscape', 120)),
  L('six', 'Six Memories', 'Six in a 3 × 2 grid', grid(48, 48, 3, 2, 552, 468), band('landscape', 120)),
  L('souvenir', 'Event Souvenir Card', 'One large photo and a details panel', [[48, 48, 1080, 1104]], [1152, 48, 600, 1104]),

  P('single', 'One large photo', 'One large portrait photo', grid(48, 48, 1, 1, 1104, 1464), 216),
  P('stack-2', 'Two stacked', 'Two, one above the other', grid(48, 48, 1, 2, 1104, 732), 192),
  P('stack-3', 'Three stacked', 'Three, one above the other', grid(48, 48, 1, 3, 1104, 488), 168),
  P('four', 'Four photo grid', 'Four in a 2 × 2 arrangement', grid(48, 48, 2, 2, 540, 732), 192),
  P('hero-2', 'Hero + 2 portrait', 'One large, two below', [[48, 48, 1104, 900], ...grid(48, 972, 2, 1, 540, 564)], 192),
  P('hero-3', 'Hero + 3 portrait', 'One large, three below', [[48, 48, 1104, 1080], ...grid(48, 1152, 3, 1, 352, 384)], 192),
  P('six', 'Six photo collage', 'Six in two columns', grid(48, 48, 2, 3, 540, 488), 168),

  S('2', 'Two photo strip', 'Two, one above the other', grid(40, 40, 1, 2, 520, 730, 20), 220),
  S('3', 'Three photo strip', 'Three, one above the other', grid(40, 40, 1, 3, 520, 486, 20), 200),
  S('4', 'Four photo strip', 'Four, one above the other', grid(40, 40, 1, 4, 520, 360, 20), 200),
  S('hero-2', 'Hero + 2 strip', 'One large, two smaller below', [[40, 40, 520, 780], ...grid(40, 840, 1, 2, 520, 340, 20)], 200)
];

/**
 * Fits a layout box onto a canvas. The canvas is normally the size the layout was drawn for; when the print size has a
 * wider safe margin than the layout's own, everything moves inside it. Spots change shape, photos are cropped, never stretched.
 */
export function fitEventBox(group: EventLayoutGroup, box: Box, W: number, H: number, safe: number): Box {
  const { canvas: [cw, ch], margin } = EVENT_LAYOUT_GROUPS[group];
  const axis = (from: number, to: number, c: number, size: number): [number, number] => {
    const m = Math.max(safe, margin * (size / c));
    const map = (v: number) => m + ((v - margin) / (c - 2 * margin)) * (size - 2 * m);
    const a = Math.round(map(from));
    return [a, Math.round(map(to)) - a];
  };
  const [x, w] = axis(box[0], box[0] + box[2], cw, W);
  const [y, h] = axis(box[1], box[1] + box[3], ch, H);
  return [x, y, w, h];
}

/** The event layout a design was made from, recognized by its photo spots. Null for other designs. */
export function layoutIdOf(design: Pick<TemplateLayout, 'widthPx' | 'heightPx' | 'layers'>): string | null {
  const boxes = (list: Box[], w: number, h: number) =>
    list
      .map(([x, y, bw, bh]) => [x / w, y / h, bw / w, bh / h])
      .sort((a, b) => a[1]! - b[1]! || a[0]! - b[0]!);
  const used = boxes(
    design.layers.flatMap((l): Box[] => (l.type === 'photo' ? [[l.x, l.y, l.w, l.h]] : [])),
    design.widthPx,
    design.heightPx
  );
  const landscape = design.widthPx > design.heightPx;
  const match = EVENT_LAYOUTS.find((l) => {
    const [w, h] = EVENT_LAYOUT_GROUPS[l.group].canvas;
    if (w > h !== landscape || l.photos.length !== used.length) return false;
    if (Math.abs(w / h - design.widthPx / design.heightPx) > 0.02) return false;
    return boxes(l.photos, w, h).every((b, i) => b.every((n, k) => Math.abs(n - used[i]![k]!) < 0.003));
  });
  return match?.id ?? null;
}
