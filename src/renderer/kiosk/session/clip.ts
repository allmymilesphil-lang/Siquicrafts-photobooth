import type { PhotoFilter } from '@shared/schemas/template';
import { applyFilter } from '../../camera/camera';
import { boomerang, encodeGif } from '../../rendering/gif';

/* Moving clip: 16 small frames about 8 per second (2 seconds), played forward and back as a looping GIF. */
export const CLIP_FRAMES = 16;
export const CLIP_GAP_MS = 110;
export const CLIP_WIDTH = 400;

function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Turns the recorded frames into the boomerang GIF, with the same look (filter) the guest chose for the print. */
export function makeClip(frames: HTMLCanvasElement[], filter: PhotoFilter, brightness: number, label: string): string {
  const rgba = frames.map((f) => {
    const c = applyFilter(f, filter, brightness);
    const ctx = c.getContext('2d')!;
    if (label) {
      const fs = Math.round(c.height * 0.075);
      ctx.font = `700 ${fs}px "Plus Jakarta Sans Variable", sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = 'rgba(0,0,0,.55)';
      ctx.shadowBlur = fs * 0.4;
      ctx.fillStyle = '#fff';
      ctx.fillText(label, c.width - fs * 0.6, c.height - fs * 0.5);
    }
    return ctx.getImageData(0, 0, c.width, c.height);
  });
  return bytesToBase64(encodeGif(boomerang(rgba), 90));
}
