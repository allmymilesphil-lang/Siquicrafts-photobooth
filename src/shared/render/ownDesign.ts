import type { Layer, PhotoLayer, TemplateLayout, TextLayer } from '../schemas/template';
import { MAX_OWN_TEXTS, type OwnDesign, type OwnText } from '../schemas/ownDesignOptions';

/**
 * Turns a published design into a guest's own design: the photo slots stay where they are (so the booth takes the
 * same number of photos and prints on the same paper), every piece of artwork is removed, and the guest's
 * background, photo frames and text are added. Pure geometry, shared by the customer app, the booth and tests.
 */
export function applyOwnDesign(layout: TemplateLayout, own: OwnDesign): TemplateLayout {
  const photos = layout.layers.filter((l): l is PhotoLayer => l.type === 'photo');
  const pad = framePad(layout);
  const layers: Layer[] = [];
  photos.forEach((p, i) => {
    const radius = own.photoShape === 'rounded' ? Math.round(Math.min(p.w, p.h) * 0.08) : 0;
    if (own.frame) {
      layers.push({
        type: 'shape',
        id: `own-frame-${i + 1}`,
        name: 'Photo frame',
        x: p.x - pad,
        y: p.y - pad,
        w: p.w + 2 * pad,
        h: p.h + 2 * pad,
        rotation: p.rotation,
        opacity: 1,
        visible: true,
        locked: true,
        shape: own.photoShape === 'oval' ? 'ellipse' : 'rect',
        fill: own.frame,
        cornerRadius: radius ? radius + pad : 0,
        usesCustomerColor: false
      });
    }
    layers.push({
      ...p,
      visible: true,
      opacity: 1,
      mask: own.photoShape === 'oval' ? 'circle' : own.photoShape === 'rounded' ? 'rounded' : 'rect',
      cornerRadius: radius
    });
  });
  own.texts.slice(0, MAX_OWN_TEXTS).forEach((t, i) => layers.push(textLayer(layout, t, i)));
  return {
    ...layout,
    background: own.color,
    backgroundPattern: own.background === 'solid' ? undefined : { kind: own.background, color: own.color2 },
    layers
  };
}

function framePad(layout: TemplateLayout) {
  return Math.max(4, Math.round(Math.min(layout.widthPx, layout.heightPx) * 0.015));
}

function textLayer(layout: TemplateLayout, t: OwnText, i: number): TextLayer {
  const w = textBoxWidth(layout);
  const h = Math.round(t.size * 1.3);
  return {
    type: 'text',
    id: `own-text-${i + 1}`,
    name: 'Text',
    x: t.x - w / 2,
    y: t.y - h / 2,
    w,
    h,
    rotation: t.rotation,
    opacity: 1,
    visible: true,
    locked: true,
    binding: 'static',
    text: t.text,
    fontFamily: t.font,
    fontSize: t.size,
    fontWeight: t.font === 'Bebas Neue' ? 400 : 700,
    italic: false,
    color: t.color,
    align: 'center',
    letterSpacing: t.font === 'Bebas Neue' ? Math.round(t.size * 0.04) : 0,
    usesCustomerColor: false
  };
}

/** Text wraps inside 90% of the print width. */
export function textBoxWidth(layout: Pick<TemplateLayout, 'widthPx'>) {
  return Math.round(layout.widthPx * 0.9);
}

/** Smallest and largest text, in template pixels, for this print size. */
export function ownTextSizeRange(layout: Pick<TemplateLayout, 'widthPx' | 'heightPx'>) {
  const base = Math.min(layout.widthPx, layout.heightPx);
  return { min: Math.round(base * 0.05), max: Math.round(base * 0.3) };
}

/** Keeps a text on the print and within the allowed sizes. */
export function fitOwnText(t: OwnText, layout: Pick<TemplateLayout, 'widthPx' | 'heightPx'>): OwnText {
  const r = ownTextSizeRange(layout);
  return {
    ...t,
    size: Math.round(Math.max(r.min, Math.min(r.max, t.size))),
    x: Math.round(Math.max(0, Math.min(layout.widthPx, t.x))),
    y: Math.round(Math.max(0, Math.min(layout.heightPx, t.y))),
    rotation: Math.round(((((t.rotation + 180) % 360) + 360) % 360) - 180)
  };
}

/** The biggest empty band (top to bottom) between photo slots, so new text lands where there is room. */
function freeBands(layout: TemplateLayout): { y: number; h: number }[] {
  const photos = layout.layers.filter((l): l is PhotoLayer => l.type === 'photo').sort((a, b) => a.y - b.y);
  const bands: { y: number; h: number }[] = [];
  let top = 0;
  for (const p of photos) {
    if (p.y > top) bands.push({ y: top, h: p.y - top });
    top = Math.max(top, p.y + p.h);
  }
  if (layout.heightPx > top) bands.push({ y: top, h: layout.heightPx - top });
  return bands.sort((a, b) => b.h - a.h);
}

/** A new text line placed in the largest free space, or the middle of the print if there is none. */
export function newOwnText(layout: TemplateLayout, existing: OwnText[], partial: Partial<OwnText> = {}): OwnText {
  const bands = freeBands(layout);
  const band = bands[existing.length % Math.max(1, bands.length)];
  const r = ownTextSizeRange(layout);
  const size = Math.round(Math.max(r.min, Math.min(band ? band.h * 0.45 : r.max, Math.min(layout.widthPx, layout.heightPx) * 0.14)));
  const y = band ? band.y + band.h / 2 : layout.heightPx / 2;
  return fitOwnText(
    {
      text: 'Siquijor',
      font: 'Dancing Script Variable',
      color: '#1D3557',
      x: layout.widthPx / 2,
      y: y + (bands.length === 0 ? existing.length * size * 1.4 : 0),
      size,
      rotation: 0,
      ...partial
    },
    layout
  );
}

/** What "Create my own" starts with: a cream strip, rounded photos and one line of text. */
export function defaultOwnDesign(layout: TemplateLayout): OwnDesign {
  return {
    background: 'solid',
    color: '#FFF8EC',
    color2: '#03AE9E',
    photoShape: 'rounded',
    frame: null,
    texts: [newOwnText(layout, [])]
  };
}
