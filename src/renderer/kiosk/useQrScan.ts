import { useEffect, useRef, useState, type RefObject } from 'react';
import jsQR from 'jsqr';
import type { KioskConfig } from '@shared/schemas/booth';
import { openCamera, stopStream } from '../camera/camera';

/** Shows the camera in `video` and reports each new QR code a guest holds up. `failed`: the camera can't be opened. */
export function useQrScan(video: RefObject<HTMLVideoElement | null>, camera: KioskConfig['camera'], on: boolean, onText: (text: string) => void) {
  const [failed, setFailed] = useState(false);
  const last = useRef('');
  const report = useRef(onText);
  report.current = onText;
  const { deviceId, width, height } = camera;
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let alive = true;
    const canvas = document.createElement('canvas');
    void openCamera({ deviceId, width, height })
      .then((s) => {
        if (!alive) return stopStream(s);
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        void v.play().catch(() => {});
        timer = setInterval(() => {
          if (!v.videoWidth) return;
          const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * k);
          canvas.height = Math.round(v.videoHeight * k);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (found?.data && found.data !== last.current) {
            last.current = found.data;
            report.current(found.data);
          }
        }, 250);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      stopStream(stream);
    };
  }, [video, on, deviceId, width, height]);
  /** Lets the same code be read again, after it did not work the first time. */
  const again = () => {
    last.current = '';
  };
  return { failed, again };
}
