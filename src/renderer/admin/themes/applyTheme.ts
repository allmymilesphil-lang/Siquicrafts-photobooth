import { EVENT_LAYOUTS } from '@shared/eventLayouts';
import { DEFAULT_PLACEMENT, themeArtFor, type EventTheme, type ThemeArt, type ThemePlacement } from '@shared/schemas/eventTheme';
import type { ImageLayer, TemplateLayout } from '@shared/schemas/template';
import { newLayerId } from '../templates/starters';

export type ThemeLook = Pick<EventTheme, 'style' | 'art' | 'assetSizes'>;

/** Position of a decoration inside the safe margin, keeping its proportions. */
export function placeDecoration(p: ThemePlacement, size: { width: number; height: number }, W: number, H: number, safe: number) {
  const maxW = W - 2 * safe;
  const maxH = H - 2 * safe;
  const wanted = (W * p.sizePct) / 100;
  const k = Math.min(wanted / size.width, maxW / size.width, maxH / size.height);
  const w = Math.max(4, Math.round(size.width * k));
  const h = Math.max(4, Math.round(size.height * k));
  const x = p.anchor.endsWith('left') ? safe : p.anchor.endsWith('right') ? W - safe - w : Math.round((W - w) / 2);
  const y = p.anchor.startsWith('top') ? safe : p.anchor.startsWith('bottom') ? H - safe - h : Math.round((H - h) / 2);
  return { x, y, w, h };
}

/**
 * Puts a theme on an event layout: background under the photos, overlay and decoration over them, words on top in the
 * theme's color and font. Photo spots are never moved, so any theme works with any layout of its formats.
 */
export function applyTheme(layout: TemplateLayout, layoutId: string, theme: ThemeLook): TemplateLayout {
  const group = EVENT_LAYOUTS.find((l) => l.id === layoutId)?.group;
  if (!group) return layout;
  const { widthPx: W, heightPx: H, bleedPx: b, safePx } = layout;
  const image = (art: ThemeArt, box: { x: number; y: number; w: number; h: number }): ImageLayer => ({
    id: newLayerId('image'),
    name: `Theme ${art.role}`,
    type: 'image',
    role: art.role,
    assetId: art.assetId,
    fit: art.role === 'decoration' ? 'contain' : 'cover',
    ...box,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: art.role !== 'decoration'
  });
  const full = { x: 0 - b, y: 0 - b, w: W + 2 * b, h: H + 2 * b };
  const background = themeArtFor(theme.art, group, layoutId, 'background');
  const overlay = themeArtFor(theme.art, group, layoutId, 'overlay');
  const decoration = themeArtFor(theme.art, group, layoutId, 'decoration');
  const words = layout.layers.filter((l) => l.type === 'text').map((l) => (l.binding === 'date' ? { ...l, color: theme.style.textColor } : { ...l, color: theme.style.textColor, fontFamily: theme.style.fontFamily }));
  return {
    ...layout,
    background: theme.style.backgroundColor,
    layers: [
      ...(background ? [image(background, full)] : []),
      ...layout.layers.filter((l) => l.type !== 'text'),
      ...(overlay ? [image(overlay, full)] : []),
      ...(decoration ? [image(decoration, placeDecoration(decoration.placement ?? DEFAULT_PLACEMENT, theme.assetSizes[decoration.assetId] ?? { width: 1, height: 1 }, W, H, safePx))] : []),
      ...words
    ]
  };
}
