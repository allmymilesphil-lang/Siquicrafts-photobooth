import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS, fitEventBox } from '@shared/eventLayouts';
import type { BoothEvent } from '@shared/schemas/event';
import type { DesignColor, DesignLook, DesignOptions, Headline } from '@shared/schemas/eventDesign';
import { DEFAULT_THEME_STYLE } from '@shared/schemas/eventTheme';
import type { PrintFormat } from '@shared/schemas/printFormat';
import type { ImageLayer, Layer, TemplateLayout, TextLayer } from '@shared/schemas/template';
import { buildLayout, startersFor, text } from '../templates/starters';
import { applyTheme, placeDecoration } from '../themes/applyTheme';

export type DesignEvent = Pick<BoothEvent, 'name' | 'eventDate' | 'location' | 'details' | 'branding'>;
export interface DesignLogo {
  assetId: string;
  width: number;
  height: number;
}
type Box = { x: number; y: number; w: number; h: number };

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const longDate = (d: string) => new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(`${d}T00:00:00Z`));

/** The words a headline choice prints; empty when the event has none. */
export function headlineText(e: DesignEvent, h: Headline): string {
  if (h === 'eventName') return e.name;
  if (h === 'couple') return [e.details.brideName, e.details.groomName].filter(Boolean).join(' & ');
  if (h === 'celebrant') return e.details.celebrant;
  return '';
}

/** The lines a design prints, in order. */
export function designLines(e: DesignEvent, o: DesignOptions) {
  return {
    headline: headlineText(e, o.headline),
    message: o.showMessage ? e.details.message : '',
    info: [o.showAge && e.details.age ? `${ordinal(e.details.age)} Birthday` : '', o.showDate ? longDate(e.eventDate) : '', o.showVenue ? e.location : ''].filter(Boolean).join('  ·  ')
  };
}

function color(c: DesignColor, themed: string, e: DesignEvent): string {
  return c === 'theme' ? themed : c === 'main' ? e.branding.primaryColor : c === 'accent' ? e.branding.accentColor : c;
}

/** Moves a box, keeping it inside the safe margin. Sideways, the box gets narrower instead of leaving the print. */
function moveBox(b: Box, dx: number, dy: number, align: DesignOptions['align'], W: number, H: number, safe: number): Box {
  const min = Math.round(b.w * 0.25);
  const limit = align === 'center' ? (b.w - min) / 2 : b.w - min;
  const d = Math.round(Math.max(-limit, Math.min(limit, dx)));
  const w = b.w - Math.abs(d) * (align === 'center' ? 2 : 1);
  return { x: d > 0 ? b.x + (b.w - w) : b.x, w, y: Math.max(safe, Math.min(H - safe - b.h, b.y + Math.round(dy))), h: b.h };
}

/**
 * Puts one event design together: photo layout, then the theme's artwork, then the logo and the event's words. Photo
 * spots stay exactly where the layout has them. The same choices always give the same layout.
 */
export function composeDesign(format: PrintFormat, layoutId: string, look: DesignLook | null, o: DesignOptions, event: DesignEvent, logo: DesignLogo | null): TemplateLayout {
  const shape = EVENT_LAYOUTS.find((l) => l.id === layoutId)!;
  const starter = startersFor(format).find((s) => s.id === layoutId);
  if (!starter) throw new Error('This layout does not fit the print size');
  const base = buildLayout(format, starter);
  const { widthPx: W, heightPx: H, safePx: safe, dpi } = base;
  const theme = look?.style ?? { ...DEFAULT_THEME_STYLE, textColor: event.branding.primaryColor };
  const style = { ...theme, backgroundColor: color(o.paperColor, theme.backgroundColor, event), textColor: color(o.textColor, theme.textColor, event), fontFamily: o.fontFamily ?? theme.fontFamily };

  const [ax, ay, aw, ah] = fitEventBox(shape.group, shape.details, W, H, safe);
  const panel = ah > aw;
  let area: Box = { x: ax, y: ay, w: aw, h: ah };
  let logoBox: Box | null = null;
  if (o.logo.show && logo) {
    if (o.logo.place !== 'beside') logoBox = placeDecoration({ anchor: o.logo.place, sizePct: o.logo.sizePct }, logo, W, H, safe);
    else if (panel) {
      logoBox = { x: ax, y: ay, w: aw, h: Math.round(ah * 0.42) };
      area = { x: ax, y: ay + Math.round(ah * 0.46), w: aw, h: ah - Math.round(ah * 0.46) };
    } else {
      const w = Math.round(Math.min(ah * (logo.width / logo.height), aw * 0.3));
      const gap = Math.round(aw * 0.025);
      logoBox = { x: ax, y: ay, w, h: ah };
      area = { x: ax + w + gap, y: ay, w: aw - w - gap, h: ah };
    }
  }

  const lines = designLines(event, o);
  const small = shape.group === 'strip' ? W : Math.min(W, H);
  const k = (shape.group === 'strip' ? 1.45 : 1) * (o.textSizePct / 100) * small;
  const wanted = [
    { name: 'Headline', words: lines.headline, size: k * 0.085, weight: 600, font: style.fontFamily },
    { name: 'Message', words: lines.message, size: k * 0.042, weight: 500, font: style.fontFamily },
    // Small details stay in a plain font so they can be read in print.
    { name: 'Details', words: lines.info, size: k * 0.032, weight: 600, font: 'Plus Jakarta Sans Variable' as const }
  ].filter((l) => l.words);
  // Height each line may take. Strips are narrow, so their small lines get room to wrap onto a second line.
  const share = (l: (typeof wanted)[number]) => (shape.group === 'strip' && l.name !== 'Headline' ? l.size * 1.5 : l.size);
  // A long low band has no room for three lines: the headline goes on the left, the small lines on the right.
  const columns = wanted.length === 3 && area.w / area.h > 6;
  const stacks = columns ? [wanted.slice(0, 1), wanted.slice(1)] : [wanted];
  const total = Math.max(...stacks.map((s) => s.reduce((n, l) => n + share(l), 0)));
  // Room for two lines of each when the details area allows; longer words shrink to fit their box.
  const blockH = Math.min(area.h, Math.round(total * 1.25 * 1.6));
  const mm = dpi / 25.4;
  const block = moveBox({ ...area, y: area.y + Math.round((area.h - blockH) / 2), h: blockH }, o.moveRightMm * mm, o.moveDownMm * mm, o.align, W, H, safe);
  const columnW = Math.floor(block.w * 0.48);
  const words: TextLayer[] = stacks.flatMap((stack, i) => {
    const x = i === 0 ? block.x : block.x + block.w - columnW;
    const sum = stack.reduce((n, l) => n + share(l), 0);
    let y = block.y;
    return stack.map((l) => {
      const h = Math.floor((blockH * share(l)) / sum);
      const layer = text(l.name, 'static', l.words.slice(0, 200), x, y, columns ? columnW : block.w, h, Math.round(Math.min(l.size, h / 1.2) * 10) / 10, { fontFamily: l.font, fontWeight: l.weight, align: o.align, autoFit: true });
      y += h;
      return layer;
    });
  });

  const used = { style, assetSizes: look?.assetSizes ?? {}, art: (look?.art ?? []).filter((a) => ({ background: o.useBackground, overlay: o.useOverlay, decoration: o.useDecoration })[a.role]) };
  const themed = applyTheme({ ...base, layers: [...base.layers.filter((l) => l.type !== 'text'), ...words] }, layoutId, used);
  const at = themed.layers.length - words.length;
  const logoLayer: ImageLayer[] = logoBox && logo ? [{ id: 'logo', name: 'Event logo', type: 'image', role: 'logo', assetId: logo.assetId, fit: 'contain', ...logoBox, rotation: 0, opacity: 1, visible: true, locked: false }] : [];
  const layers: Layer[] = [...themed.layers.slice(0, at), ...logoLayer, ...themed.layers.slice(at)].map((l, i) => ({ ...l, id: `${l.type}-${i + 1}`, ...(l.type === 'text' ? { fontFamily: wanted.find((w) => w.name === l.name)!.font } : {}) }) as Layer);
  return { ...themed, layers };
}

/** The enabled print size of a layout, if the booth has one. */
export function formatForLayout(formats: PrintFormat[], layoutId: string): PrintFormat | undefined {
  const group = EVENT_LAYOUTS.find((l) => l.id === layoutId)?.group;
  if (!group) return undefined;
  const [w, h] = EVENT_LAYOUT_GROUPS[group].sizeMm;
  return formats.find((f) => f.enabled && Math.abs(f.widthMm - w) < 0.05 && Math.abs(f.heightMm - h) < 0.05);
}
