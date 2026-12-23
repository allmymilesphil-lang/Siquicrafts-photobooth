/** Pure geometry used by the template renderer. Kept free of DOM APIs so it can be unit tested. */

export interface DrawRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Where to draw a source image inside a box.
 * cover: fill the box, crop the overflow equally from both sides (center crop).
 * contain: show the whole image, letterboxed and centered.
 * stretch: ignore aspect ratio.
 */
export function fitRect(srcW: number, srcH: number, boxX: number, boxY: number, boxW: number, boxH: number, fit: 'cover' | 'contain' | 'stretch'): DrawRect {
  if (fit === 'stretch' || srcW <= 0 || srcH <= 0) return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: boxX, dy: boxY, dw: boxW, dh: boxH };
  const srcRatio = srcW / srcH;
  const boxRatio = boxW / boxH;
  if (fit === 'cover') {
    if (srcRatio > boxRatio) {
      const sw = srcH * boxRatio;
      return { sx: (srcW - sw) / 2, sy: 0, sw, sh: srcH, dx: boxX, dy: boxY, dw: boxW, dh: boxH };
    }
    const sh = srcW / boxRatio;
    return { sx: 0, sy: (srcH - sh) / 2, sw: srcW, sh, dx: boxX, dy: boxY, dw: boxW, dh: boxH };
  }
  if (srcRatio > boxRatio) {
    const dh = boxW / srcRatio;
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: boxX, dy: boxY + (boxH - dh) / 2, dw: boxW, dh };
  }
  const dw = boxH * srcRatio;
  return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: boxX + (boxW - dw) / 2, dy: boxY, dw, dh: boxH };
}

/** Splits text into lines that fit `maxWidth`, using a measuring function. Respects explicit newlines. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = words[0]!;
    for (const w of words.slice(1)) {
      const next = `${line} ${w}`;
      if (measure(next) <= maxWidth) line = next;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Largest font size, up to `size`, at which `text` fits inside a w × h box when wrapped. Long names shrink; nothing grows.
 * `measureAt` gives the width of a string at a font size.
 */
export function fitFontSize(text: string, size: number, w: number, h: number, measureAt: (s: string, size: number) => number, lineHeight = 1.2): number {
  for (let s = size; s > 6; s *= 0.96) {
    const lines = wrapText(text, w, (t) => measureAt(t, s));
    if (lines.length * s * lineHeight <= h && lines.every((l) => measureAt(l, s) <= w)) return s;
  }
  return 6;
}

/** Snaps a value to the nearest guide within `threshold`, returning the snapped value and the guide used. */
export function snap(value: number, guides: number[], threshold: number): { value: number; guide: number | null } {
  let best: number | null = null;
  let bestD = threshold + 1;
  for (const g of guides) {
    const d = Math.abs(g - value);
    if (d <= threshold && d < bestD) {
      best = g;
      bestD = d;
    }
  }
  return best === null ? { value, guide: null } : { value: best, guide: best };
}

/** A guest's zoom and position for a photo inside its box: zoom ≥ 1, x and y from -1 to 1 (0 = centred). */
export interface Pan {
  zoom: number;
  x: number;
  y: number;
}

/** Narrows the part of the photo that `fitRect` shows. The box stays filled: the photo can't be moved past its edges. */
export function panRect(r: DrawRect, srcW: number, srcH: number, p: Pan): DrawRect {
  const sw = r.sw / p.zoom;
  const sh = r.sh / p.zoom;
  const freeX = (srcW - sw) / 2;
  const freeY = (srcH - sh) / 2;
  return { ...r, sw, sh, sx: freeX * (1 - p.x), sy: freeY * (1 - p.y) };
}

/** The new pan after dragging the photo by dx, dy (box units) in a box of the given size. */
export function movePan(srcW: number, srcH: number, boxW: number, boxH: number, p: Pan, dx: number, dy: number, fit: 'cover' | 'contain' = 'cover'): Pan {
  const r = fitRect(srcW, srcH, 0, 0, boxW, boxH, fit);
  const perPx = r.sw / p.zoom / r.dw; // photo pixels per box unit
  const freeX = (srcW - r.sw / p.zoom) / 2;
  const freeY = (srcH - r.sh / p.zoom) / 2;
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { zoom: p.zoom, x: freeX > 0.5 ? clamp(p.x + (dx * perPx) / freeX) : 0, y: freeY > 0.5 ? clamp(p.y + (dy * perPx) / freeY) : 0 };
}
