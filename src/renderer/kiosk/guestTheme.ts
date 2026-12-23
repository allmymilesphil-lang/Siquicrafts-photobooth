import type { CSSProperties } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';

/** The SiquiCrafts colors a booth starts with (Settings → Tourist Mode). They get the full sunset-and-sea look. */
const BRAND = { primary: '#03ae9e', accent: '#f7931e' };

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
function luminance(c: number[]) {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Contrast of white text on this color. */
export const contrastWithWhite = (color: string) => 1.05 / (luminance(rgb(color)) + 0.05);

/** The same color, darkened just enough for white text to be easy to read on it. */
export function readable(color: string): string {
  let c: number[] = rgb(color);
  while (1.05 / (luminance(c) + 0.05) < 4.6) c = c.map((v) => v * 0.94);
  return hex(c);
}

/** Colors of the guest screens, from the booth's or the event's main and accent color. */
export function guestTheme(c: Pick<KioskConfig, 'primaryColor' | 'accentColor'>): CSSProperties {
  const brand = c.primaryColor.toLowerCase() === BRAND.primary && c.accentColor.toLowerCase() === BRAND.accent;
  const main = readable(c.primaryColor);
  const mix = (a: string, pct: number, b = '#fff') => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
  const v: Record<string, string> = brand
    ? { main: '#00756a', hot: '#c9285f', pick: '#ec3f7c', paper: '#fff8ea', line: '#eadcc0', wash: '#dff5f2', sky1: '#fff4d8', sky2: '#ffd694', sky3: '#ff9d7d', sun: '#fff1b8', sea1: '#ec6a6e', sea2: '#0fa7a5', sea3: '#038a8c', sea4: '#046a74' }
    : { main, hot: main, pick: c.accentColor, paper: mix(c.accentColor, 7), line: mix(c.accentColor, 26), wash: mix(c.primaryColor, 14), sky1: mix(c.accentColor, 8), sky2: mix(c.accentColor, 24), sky3: mix(c.accentColor, 42), sun: mix(c.accentColor, 6), sea1: mix(c.accentColor, 75), sea2: mix(c.primaryColor, 70), sea3: c.primaryColor, sea4: main };
  return Object.fromEntries([...Object.entries(v).map(([k, x]) => [`--g-${k}`, x]), ['--k-primary', v.main], ['--k-accent', v.pick]]) as CSSProperties;
}
