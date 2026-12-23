import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { drawPose } from '../guestArt';
import type { Pose } from '../poses';
import { previewCopy } from './choices';

/**
 * The live camera with a frame around the part that will be on the print. The picture is sized so that the frame fills
 * the screen; everything outside it is dimmed.
 */
export function CameraScreen({
  video,
  mirror,
  shape,
  pose,
  title,
  text,
  shots,
  photos,
  current,
  count,
  flash,
  lost,
  hint,
  children
}: {
  video: RefObject<HTMLVideoElement | null>;
  mirror: boolean;
  /** Shape of the photo spot; null shows the whole camera picture. */
  shape: { ratio: number; round: boolean } | null;
  pose: Pose | null;
  title: string;
  text: string;
  shots: number[];
  photos: Map<number, HTMLCanvasElement>;
  /** The photo being taken now. */
  current: number | null;
  count: number | null;
  flash: boolean;
  lost: boolean;
  hint: string | null;
  children?: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [source, setSource] = useState({ w: 16, h: 9 });
  useLayoutEffect(() => {
    const el = area.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const readSource = () => {
    const v = video.current;
    if (v?.videoWidth) setSource({ w: v.videoWidth, h: v.videoHeight });
  };

  // The part of the camera picture the print uses, in camera pixels (the same centered crop as the print).
  const ratio = shape?.ratio ?? source.w / source.h;
  const cropW = Math.min(source.w, source.h * ratio);
  const cropH = cropW / ratio;
  const k = size.w ? Math.min((size.w * 0.94) / cropW, (size.h * 0.92) / cropH) : 0;

  return (
    <div className="ks ks--camera">
      <div className="cam" ref={area}>
        <video
          ref={video}
          muted
          playsInline
          className={mirror ? 'is-mirrored' : ''}
          aria-label="Camera"
          style={{ width: source.w * k, height: source.h * k }}
          onLoadedMetadata={readSource}
          onResize={readSource}
        />
        <div className={`cam__frame${shape?.round ? ' is-round' : ''}`} style={{ width: cropW * k, height: cropH * k }} aria-hidden />
        {count !== null && (
          <div className="cam__count" key={count} aria-live="assertive">
            {count}
          </div>
        )}
        <div className="cam__pose">
          {pose && <PoseFigure pose={pose} />}
          <div>
            <span className="cam__title">{title}</span>
            <strong>{text}</strong>
          </div>
        </div>
        {hint && <div className="cam__hint">{hint}</div>}
        {children}
      </div>
      <div className="ks__thumbs" aria-label="Photos taken">
        {shots.map((n) => (
          <Shot key={n} n={n} photo={photos.get(n)} current={current === n} mirror={mirror} />
        ))}
      </div>
      {flash && <div className="cam__flash" />}
      {lost && (
        <div className="cam__lost" role="alert">
          <div className="kspinner" />
          <h2>The camera is taking a moment</h2>
          <p>{photos.size > 0 ? `Your ${photos.size === 1 ? 'photo is' : `${photos.size} photos are`} safe. We continue as soon as the camera is back.` : 'We start as soon as the camera is ready.'}</p>
          <p className="cam__lost-staff">If this takes long, please call our staff.</p>
        </div>
      )}
    </div>
  );
}

function PoseFigure({ pose }: { pose: Pose }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => drawPose(ref.current!, pose.id), [pose.id]);
  return <canvas ref={ref} width={260} height={260} aria-hidden />;
}

function Shot({ n, photo, current, mirror }: { n: number; photo?: HTMLCanvasElement; current: boolean; mirror: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !photo) return;
    const small = previewCopy(photo, 300);
    c.width = small.width;
    c.height = small.height;
    c.getContext('2d')!.drawImage(small, 0, 0);
  }, [photo]);
  return (
    <span className={`ks__thumb${photo ? ' is-done' : ''}${current ? ' is-now' : ''}`}>
      {photo ? <canvas ref={ref} className={mirror ? 'is-mirrored' : ''} aria-label={`Photo ${n} taken`} /> : n}
    </span>
  );
}
