import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { stopStream } from '../../camera/camera';

const RETRY_MS = 2000;
/** No new picture for this long means the camera has frozen, even if the system still lists it. */
const FROZEN_MS = 4000;
const TICK_MS = 500;

/**
 * Watches the live camera while a camera screen is showing. When it is unplugged or freezes, `lost` turns true and the
 * camera is reopened every two seconds until it returns.
 */
export function useCameraWatch({
  active,
  video,
  stream,
  reopen,
  onLost,
  onBack
}: {
  active: boolean;
  video: RefObject<HTMLVideoElement | null>;
  stream: RefObject<MediaStream | null>;
  reopen: () => Promise<MediaStream>;
  onLost: () => void;
  onBack: () => void;
}) {
  const [lost, setLost] = useState(false);
  const lostRef = useRef(false);
  const mounted = useRef(true);
  const cb = useRef({ reopen, onLost, onBack });
  cb.current = { reopen, onLost, onBack };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let busy = false;
    let nextTry = 0;
    let lastTime = -1;
    let lastMove = performance.now();

    const live = () => stream.current?.getVideoTracks()[0]?.readyState === 'live';
    const showing = () => !!video.current && video.current.readyState >= 2 && video.current.videoWidth > 0;
    const set = (v: boolean) => {
      if (lostRef.current === v) return;
      lostRef.current = v;
      setLost(v);
      if (v) cb.current.onLost();
      else cb.current.onBack();
    };

    const tick = async () => {
      if (busy || stopped) return;
      const now = performance.now();
      const t = video.current?.currentTime ?? -1;
      // A window that is covered or hidden may pause video; that is not a camera problem.
      if (t !== lastTime || document.visibilityState !== 'visible') {
        lastTime = t;
        lastMove = now;
      }
      if (live() && now - lastMove < FROZEN_MS) {
        if (showing()) set(false);
        return;
      }
      set(true);
      if (now < nextTry) return;
      busy = true;
      try {
        stopStream(stream.current);
        stream.current = null;
        const s = await cb.current.reopen();
        if (stopped || !mounted.current) return stopStream(s);
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
        lastTime = -1;
      } catch {
        // Not back yet: try again soon.
      } finally {
        nextTry = performance.now() + RETRY_MS;
        lastMove = performance.now();
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), TICK_MS);
    const soon = () => {
      nextTry = 0;
    };
    navigator.mediaDevices.addEventListener('devicechange', soon);
    return () => {
      stopped = true;
      clearInterval(timer);
      navigator.mediaDevices.removeEventListener('devicechange', soon);
      lostRef.current = false;
      setLost(false);
    };
  }, [active, stream, video]);

  /** Waits until the camera shows a picture. Returns true when it had to wait because the camera was lost. */
  const whenReady = useCallback(
    async (onWait?: () => void) => {
      const ok = () =>
        !lostRef.current && stream.current?.getVideoTracks()[0]?.readyState === 'live' && !!video.current && video.current.readyState >= 2 && video.current.videoWidth > 0;
      if (ok()) return false;
      onWait?.();
      let wasLost = false;
      while (mounted.current && !ok()) {
        wasLost ||= lostRef.current;
        await new Promise((r) => setTimeout(r, 100));
      }
      return wasLost;
    },
    [stream, video]
  );

  return { lost, whenReady };
}
