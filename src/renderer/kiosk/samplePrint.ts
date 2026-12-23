import type { KioskTemplate, Party } from '@shared/schemas/session';
import { renderToPng, type Drawable } from '../rendering/renderTemplate';
import { sampleScene } from './guestArt';
import { poseFor } from './poses';

const made = new Map<string, Promise<string | null>>();

/**
 * A design filled with drawn characters, so guests see what a finished print looks like before the camera is on.
 * Falls back to the design's own picture when it can't be drawn.
 */
export function samplePrint(t: KioskTemplate, party: Party): Promise<string | null> {
  // A new version of a design has a new picture.
  const key = `${party}|${t.id}|${t.previewUrl}`;
  let p = made.get(key);
  if (!p) {
    const photos = new Map<number, Drawable>();
    for (const l of t.layout.layers) if (l.type === 'photo' && !photos.has(l.captureIndex)) photos.set(l.captureIndex, sampleScene(party, poseFor(party, l.captureIndex).id));
    p = renderToPng(t.layout, t.assetUrls, { scale: 1, maxSide: 1100, includeBleed: false, photos }).catch(() => t.previewUrl);
    if (made.size > 200) made.clear();
    made.set(key, p);
  }
  return p;
}
