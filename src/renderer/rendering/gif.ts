/**
 * Small animated GIF encoder for the booth's moving clip (boomerang). Written here instead of adding a package.
 * One shared 256-colour palette is chosen for all frames (median cut), so colours stay steady while the clip plays.
 * Pure functions on RGBA pixel arrays, so it runs in the kiosk window and in unit tests alike.
 */
export interface RgbaFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Forward then back again, without repeating the two end frames: 1 2 3 4 3 2 → loops smoothly. */
export function boomerang<T>(frames: T[]): T[] {
  if (frames.length < 3) return frames.slice();
  return [...frames, ...frames.slice(1, -1).reverse()];
}

/** Median-cut palette of up to 256 colours from a sample of the frames' pixels. Returns [r,g,b, r,g,b, ...]. */
export function buildPalette(frames: RgbaFrame[], maxSamples = 60_000): Uint8Array {
  const total = frames.reduce((n, f) => n + f.width * f.height, 0);
  const step = Math.max(1, Math.floor(total / maxSamples));
  const px: number[] = [];
  let k = 0;
  for (const f of frames) {
    const n = f.width * f.height;
    for (let i = k % step; i < n; i += step) px.push((f.data[i * 4]! << 16) | (f.data[i * 4 + 1]! << 8) | f.data[i * 4 + 2]!);
    k += n;
  }
  if (px.length === 0) px.push(0);
  type Box = { p: number[]; range: number; ch: number };
  const measure = (p: number[]): Box => {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (const c of p) {
      for (let j = 0; j < 3; j++) {
        const v = (c >> (16 - 8 * j)) & 255;
        if (v < lo[j]!) lo[j] = v;
        if (v > hi[j]!) hi[j] = v;
      }
    }
    const r = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
    const ch = r[0]! >= r[1]! && r[0]! >= r[2]! ? 0 : r[1]! >= r[2]! ? 1 : 2;
    return { p, range: r[ch]!, ch };
  };
  const boxes: Box[] = [measure(px)];
  while (boxes.length < 256) {
    let best = -1, score = 0;
    boxes.forEach((b, i) => {
      const s = b.range * Math.sqrt(b.p.length);
      if (b.p.length > 1 && b.range > 0 && s > score) (score = s), (best = i);
    });
    if (best < 0) break;
    const b = boxes[best]!;
    const sh = 16 - 8 * b.ch;
    b.p.sort((x, y) => ((x >> sh) & 255) - ((y >> sh) & 255));
    const mid = b.p.length >> 1;
    boxes.splice(best, 1, measure(b.p.slice(0, mid)), measure(b.p.slice(mid)));
  }
  const pal = new Uint8Array(256 * 3);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0;
    for (const c of b.p) (r += (c >> 16) & 255), (g += (c >> 8) & 255), (bl += c & 255);
    const n = b.p.length;
    pal[i * 3] = Math.round(r / n);
    pal[i * 3 + 1] = Math.round(g / n);
    pal[i * 3 + 2] = Math.round(bl / n);
  });
  return pal;
}

/** Maps pixels to the nearest palette colour (cached per 5-bit colour, so it stays fast). */
function indexer(pal: Uint8Array) {
  const cache = new Int16Array(32768).fill(-1);
  return (r: number, g: number, b: number): number => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const hit = cache[key]!;
    if (hit >= 0) return hit;
    let best = 0, bd = Infinity;
    for (let i = 0; i < 256; i++) {
      const dr = pal[i * 3]! - r, dg = pal[i * 3 + 1]! - g, db = pal[i * 3 + 2]! - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) (bd = d), (best = i);
    }
    cache[key] = best;
    return best;
  };
}

class Bytes {
  private buf = new Uint8Array(1 << 16);
  length = 0;
  byte(b: number) {
    if (this.length === this.buf.length) {
      const n = new Uint8Array(this.buf.length * 2);
      n.set(this.buf);
      this.buf = n;
    }
    this.buf[this.length++] = b & 255;
  }
  word(w: number) {
    this.byte(w);
    this.byte(w >> 8);
  }
  bytes(a: ArrayLike<number>) {
    for (let i = 0; i < a.length; i++) this.byte(a[i]!);
  }
  done() {
    return this.buf.slice(0, this.length);
  }
}

/** GIF LZW compression of 8-bit palette indices, written as data sub-blocks. */
function lzw(out: Bytes, idx: Uint8Array) {
  const MIN = 8, CLEAR = 256, EOI = 257;
  out.byte(MIN);
  const block = new Uint8Array(255);
  let blen = 0, acc = 0, nbits = 0;
  const flushBlock = () => {
    if (!blen) return;
    out.byte(blen);
    out.bytes(block.subarray(0, blen));
    blen = 0;
  };
  const emit = (code: number, size: number) => {
    acc |= code << nbits;
    nbits += size;
    while (nbits >= 8) {
      block[blen++] = acc & 255;
      if (blen === 255) flushBlock();
      acc >>>= 8;
      nbits -= 8;
    }
  };
  // Dictionary as a hash table keyed by (prefix code << 8 | next index); "gen" marks entries from the current table.
  const codes = new Int32Array(4096 * 256);
  const gens = new Int32Array(4096 * 256);
  let gen = 1, next = EOI + 1, size = MIN + 1;
  emit(CLEAR, size);
  let prefix = idx[0] ?? 0;
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i]!;
    const key = (prefix << 8) | k;
    if (gens[key] === gen) {
      prefix = codes[key]!;
      continue;
    }
    emit(prefix, size);
    if (next < 4096) {
      codes[key] = next;
      gens[key] = gen;
      if (next === 1 << size && size < 12) size++;
      next++;
    } else {
      emit(CLEAR, size);
      gen++;
      next = EOI + 1;
      size = MIN + 1;
    }
    prefix = k;
  }
  emit(prefix, size);
  emit(EOI, size);
  if (nbits > 0) emit(0, 8 - nbits);
  flushBlock();
  out.byte(0);
}

/** Encodes frames (all the same size) as a looping GIF. delayMs is rounded to hundredths of a second. */
export function encodeGif(frames: RgbaFrame[], delayMs = 90): Uint8Array {
  if (frames.length === 0) throw new Error('No frames');
  const { width, height } = frames[0]!;
  if (frames.some((f) => f.width !== width || f.height !== height)) throw new Error('Frames differ in size');
  const pal = buildPalette(frames);
  const near = indexer(pal);
  const out = new Bytes();
  out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
  out.word(width);
  out.word(height);
  out.byte(0xf7); // global colour table, 8 bits, 256 entries
  out.byte(0);
  out.byte(0);
  out.bytes(pal);
  // Loop forever (NETSCAPE2.0)
  out.bytes([0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00]);
  const cs = Math.max(2, Math.round(delayMs / 10));
  const idx = new Uint8Array(width * height);
  for (const f of frames) {
    out.bytes([0x21, 0xf9, 0x04, 0x04, cs & 255, cs >> 8, 0x00, 0x00]); // keep previous frame, no transparency
    out.byte(0x2c);
    out.word(0);
    out.word(0);
    out.word(width);
    out.word(height);
    out.byte(0);
    for (let i = 0, j = 0; i < idx.length; i++, j += 4) idx[i] = near(f.data[j]!, f.data[j + 1]!, f.data[j + 2]!);
    lzw(out, idx);
  }
  out.byte(0x3b);
  return out.done();
}

/** True when the bytes look like a GIF file. */
export const isGif = (b: Uint8Array) => b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38;
