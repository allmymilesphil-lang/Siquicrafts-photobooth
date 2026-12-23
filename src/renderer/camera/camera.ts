import type { PhotoFilter } from '@shared/schemas/template';

/**
 * Webcam access through the browser media APIs (built-in FaceTime camera or a USB webcam).
 * Professional cameras (DSLR/mirrorless) need a separate driver and are not handled here.
 */
export interface CameraChoice {
  deviceId: string;
  width: number;
  height: number;
}

export async function listCameras(): Promise<Array<{ deviceId: string; label: string }>> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

export async function openCamera(c: CameraChoice): Promise<MediaStream> {
  const video: MediaTrackConstraints = { width: { ideal: c.width }, height: { ideal: c.height }, frameRate: { ideal: 30 } };
  if (c.deviceId) video.deviceId = { exact: c.deviceId };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (e) {
    // The saved camera may have been unplugged: fall back to the default camera rather than failing the booth.
    if (c.deviceId && e instanceof DOMException && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
      return navigator.mediaDevices.getUserMedia({ video: { ...video, deviceId: undefined }, audio: false });
    }
    throw e;
  }
}

/**
 * Opens the same camera again after it was unplugged. Never switches to another camera (the Mac's own camera faces the
 * operator, not the guest). A camera moved to another USB port can get a new id, so its name is tried too.
 */
export async function reopenCamera(c: CameraChoice, label: string): Promise<MediaStream> {
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const same = cams.find((d) => d.deviceId === c.deviceId) ?? cams.find((d) => !!label && d.label === label);
  if (!same) throw new DOMException('The camera is not connected', 'NotFoundError');
  const video: MediaTrackConstraints = { width: { ideal: c.width }, height: { ideal: c.height }, frameRate: { ideal: 30 }, deviceId: { exact: same.deviceId } };
  return navigator.mediaDevices.getUserMedia({ video, audio: false });
}

export function stopStream(s: MediaStream | null | undefined) {
  s?.getTracks().forEach((t) => t.stop());
}

export function streamInfo(s: MediaStream): { label: string; width: number; height: number } {
  const t = s.getVideoTracks()[0];
  const st = t?.getSettings() ?? {};
  return { label: t?.label ?? '', width: st.width ?? 0, height: st.height ?? 0 };
}

/** Human-readable reason for a getUserMedia failure. */
export function cameraErrorMessage(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError') return 'Camera access was denied. On a Mac, allow it in System Settings → Privacy & Security → Camera.';
    if (e.name === 'NotFoundError') return 'No camera was found. Connect a webcam and try again.';
    if (e.name === 'NotReadableError') return 'The camera is in use by another app (for example Zoom or FaceTime). Close it and try again.';
    if (e.name === 'OverconstrainedError') return 'The chosen camera is not connected.';
    return `${e.name}: ${e.message}`;
  }
  return String(e);
}

/** Grabs the current video frame at the camera's full resolution. Saved photos are never mirrored. */
export function captureFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
  return c;
}

export function canvasToJpegBase64(c: HTMLCanvasElement, quality = 0.92): Promise<string> {
  return blobToBase64(c, 'image/jpeg', quality);
}
export function canvasToPngBase64(c: HTMLCanvasElement): Promise<string> {
  return blobToBase64(c, 'image/png');
}

async function blobToBase64(c: HTMLCanvasElement, type: string, quality?: number): Promise<string> {
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode image'))), type, quality));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/** SiquiCrafts photo looks, as canvas filters. Applied to the photos only, never to template artwork. */
export const FILTER_CSS: Record<PhotoFilter, string> = {
  original: 'none',
  bw: 'grayscale(1) contrast(1.08)',
  'warm-vintage': 'sepia(0.35) saturate(1.1) contrast(0.95) brightness(1.04)',
  'tropical-warm': 'saturate(1.35) contrast(1.06) sepia(0.12) brightness(1.04)',
  'soft-film': 'contrast(0.88) saturate(0.85) brightness(1.06)'
};

/** `brightness`: percent brighter (+) or darker (-). */
export function applyFilter(src: HTMLCanvasElement, filter: PhotoFilter, brightness = 0): HTMLCanvasElement {
  if (filter === 'original' && !brightness) return src;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d')!;
  ctx.filter = [filter === 'original' ? '' : FILTER_CSS[filter], brightness ? `brightness(${1 + brightness / 100})` : ''].join(' ').trim();
  ctx.drawImage(src, 0, 0);
  return c;
}
