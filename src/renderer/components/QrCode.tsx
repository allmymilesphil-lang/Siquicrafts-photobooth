import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** Draws a QR code for a link, as an SVG image. Medium error correction survives a little glare on a screen. */
export function QrCode({ value, size, label }: { value: string; size: number | string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toString(value, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#00265C', light: '#FFFFFF' } }).then((svg) => {
      if (alive) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    });
    return () => {
      alive = false;
    };
  }, [value]);
  return src ? <img src={src} alt={label} width={size} height={size} style={{ width: size, height: size, imageRendering: 'pixelated' }} /> : <span style={{ display: 'inline-block', width: size, height: size }} />;
}
