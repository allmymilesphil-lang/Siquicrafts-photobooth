import { describe, expect, it } from 'vitest';
import { boomerang, buildPalette, encodeGif, isGif, type RgbaFrame } from '../../src/renderer/rendering/gif';

/** Minimal GIF reader for the test: returns each frame's palette indices (global palette, full-size frames). */
function decode(b: Uint8Array) {
  let p = 6;
  const w = b[p]! | (b[p + 1]! << 8), h = b[p + 2]! | (b[p + 3]! << 8);
  const flags = b[p + 4]!;
  p += 7;
  const palSize = 3 * (1 << ((flags & 7) + 1));
  const pal = b.slice(p, p + palSize);
  p += palSize;
  const frames: Uint8Array[] = [];
  let loops = false;
  const delays: number[] = [];
  const blocks = () => {
    const parts: number[] = [];
    for (let n = b[p++]!; n; n = b[p++]!) {
      for (let i = 0; i < n; i++) parts.push(b[p + i]!);
      p += n;
    }
    return parts;
  };
  while (p < b.length) {
    const t = b[p++]!;
    if (t === 0x3b) break;
    if (t === 0x21) {
      const label = b[p++]!;
      if (label === 0xff) loops = true;
      if (label === 0xf9) delays.push(b[p + 2]! | (b[p + 3]! << 8));
      blocks();
      continue;
    }
    expect(t).toBe(0x2c);
    p += 9;
    const min = b[p++]!;
    const data = blocks();
    const out: number[] = [];
    const clear = 1 << min, eoi = clear + 1;
    let size = min + 1, dict: number[][] = [], prev: number[] | null = null, bit = 0;
    const reset = () => {
      dict = [];
      for (let i = 0; i < clear; i++) dict[i] = [i];
      dict[clear] = [];
      dict[eoi] = [];
      size = min + 1;
      prev = null;
    };
    reset();
    for (;;) {
      let code = 0;
      for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << i;
      if (code === clear) {
        reset();
        continue;
      }
      if (code === eoi) break;
      let entry: number[];
      if (code < dict.length) entry = dict[code]!;
      else entry = [...prev!, prev![0]!];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]!]);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    frames.push(Uint8Array.from(out));
  }
  return { w, h, pal, frames, loops, delays };
}

const frame = (w: number, h: number, fn: (x: number, y: number) => [number, number, number]): RgbaFrame => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    data.set([r, g, b, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
};

describe('moving clip GIF', () => {
  it('plays forward then back without repeating the ends', () => {
    expect(boomerang([1, 2, 3, 4])).toEqual([1, 2, 3, 4, 3, 2]);
    expect(boomerang([1, 2])).toEqual([1, 2]);
  });

  it('keeps few colours exactly', () => {
    const pal = buildPalette([frame(4, 4, (x) => (x < 2 ? [255, 0, 0] : [0, 0, 255]))]);
    const cols = new Set<string>();
    for (let i = 0; i < 256; i++) cols.add(`${pal[i * 3]},${pal[i * 3 + 1]},${pal[i * 3 + 2]}`);
    expect(cols.has('255,0,0')).toBe(true);
    expect(cols.has('0,0,255')).toBe(true);
  });

  it('encodes a looping GIF whose frames decode back to the right colours', () => {
    // Big enough with enough colours that the LZW table fills up and resets several times.
    const frames = [0, 1, 2].map((s) => frame(160, 120, (x, y) => [(x * 7 + s * 40) & 255, (y * 5 + x * 3) & 255, ((x ^ y) * 9 + s) & 255]));
    const gif = encodeGif(frames, 80);
    expect(isGif(gif)).toBe(true);
    const d = decode(gif);
    expect([d.w, d.h, d.frames.length, d.loops]).toEqual([160, 120, 3, true]);
    expect(d.delays).toEqual([8, 8, 8]);
    for (let f = 0; f < 3; f++) {
      expect(d.frames[f]!.length).toBe(160 * 120);
      let err = 0;
      for (let i = 0; i < 160 * 120; i++) {
        const c = d.frames[f]![i]!;
        for (let j = 0; j < 3; j++) err += Math.abs(d.pal[c * 3 + j]! - frames[f]!.data[i * 4 + j]!);
      }
      expect(err / (160 * 120 * 3)).toBeLessThan(20); // 256 colours for a busy test pattern: close, not exact
    }
  });

  it('refuses frames of different sizes', () => {
    expect(() => encodeGif([frame(2, 2, () => [0, 0, 0]), frame(3, 2, () => [0, 0, 0])])).toThrow();
  });
});
