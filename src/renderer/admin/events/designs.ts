import type { BoothEvent } from '@shared/schemas/event';
import type { EventDesign } from '@shared/schemas/eventDesign';
import { photoSlotCount, type TemplateLayout } from '@shared/schemas/template';
import { api } from '../../lib/api';
import { renderToPng, samplePhotos } from '../../rendering/renderTemplate';
import { composeDesign, formatForLayout, type DesignLogo } from './composeDesign';

export async function eventLogo(e: Pick<BoothEvent, 'branding'>): Promise<(DesignLogo & { url: string }) | null> {
  if (!e.branding.logoAssetId) return null;
  const a = await api('assets:get', { id: e.branding.logoAssetId });
  return { assetId: a.id, width: a.width ?? 1, height: a.height ?? 1, url: a.url };
}

/** Same picture as the print: with sample photos while designing, or with numbered photo spots like other saved templates. */
export const renderDesign = (layout: TemplateLayout, urls: Record<string, string>, kind: 'live' | 'saved') =>
  renderToPng(layout, urls, kind === 'live' ? { scale: 1, maxSide: 1040, includeBleed: false, photos: samplePhotos(photoSlotCount(layout)) } : { scale: 1, maxSide: 640, includeBleed: false, labelPlaceholders: true });

/** A saved design with sample photos, for the print preview (small) or a test print (full print size, with bleed). */
export async function designPicture(d: EventDesign, full: boolean): Promise<string> {
  const t = await api('templates:get', { id: d.templateId });
  const url = await renderToPng(t.layout, t.assetUrls, { scale: 1, ...(full ? {} : { maxSide: 1000 }), includeBleed: true, photos: samplePhotos(photoSlotCount(t.layout)) });
  return url.split(',')[1]!;
}

/**
 * Brings an event's designs up to date after its name, date, message, logo or colors changed. Designs that already match
 * are left alone, and so are designs changed by hand. Returns how many changed.
 */
export async function refreshDesigns(event: BoothEvent): Promise<number> {
  const designs = (await api('eventDesigns:list', { eventId: event.id })).filter((d) => !d.editedByHand);
  if (!designs.length) return 0;
  const [formats, logo] = await Promise.all([api('formats:list'), eventLogo(event)]);
  let changed = 0;
  for (const d of designs) if (await refreshOne(event, d, formats, logo)) changed++;
  return changed;
}

async function refreshOne(event: BoothEvent, d: EventDesign, formats: Parameters<typeof formatForLayout>[0], logo: Awaited<ReturnType<typeof eventLogo>>): Promise<boolean> {
  const format = formatForLayout(formats, d.layoutId);
  if (!format) return false;
  const layout = composeDesign(format, d.layoutId, d.look, d.options, event, logo);
  const now = await api('templates:get', { id: d.templateId });
  if (now.name === `${event.name.slice(0, 50)} · ${now.name.split(' · ').at(-1)}` && sameLayout(now.layout, layout)) return false;
  const previewPng = await renderDesign(layout, { ...d.assetUrls, ...(logo ? { [logo.assetId]: logo.url } : {}) }, 'saved');
  await api('eventDesigns:save', { eventId: event.id, id: d.id, input: { layoutId: d.layoutId, themeId: d.themeId, look: d.look, options: d.options, layout, previewPng } });
  return true;
}

/** Compares layouts whatever the order of their fields. */
function sameLayout(a: TemplateLayout, b: TemplateLayout): boolean {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
