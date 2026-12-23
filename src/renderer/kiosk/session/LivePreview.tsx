import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_ZOOM, type PhotoCrop, type PlacedSticker, type StartedSession } from '@shared/schemas/session';
import type { PhotoFilter, PhotoLayer } from '@shared/schemas/template';
import { movePan, type Pan } from '@shared/render/geometry';
import { applyFilter } from '../../camera/camera';
import { canvasSize, renderToCanvas, type Drawable, type RenderValues } from '../../rendering/renderTemplate';
import { drawStickers, hitSticker, type StampInfo, type StickerImages } from '../../rendering/stickers';
import { useStickerGestures } from '../../rendering/useStickerGestures';
import { previewCopy, slotPhotos, spotAt, spotPans } from './choices';

export function PhotoThumb({ canvas, filter, brightness = 0 }: { canvas?: HTMLCanvasElement; filter: PhotoFilter; brightness?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const small = useMemo(() => canvas && previewCopy(canvas, 320), [canvas]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !small) return;
    c.width = small.width;
    c.height = small.height;
    const ctx = c.getContext('2d')!;
    ctx.filter = 'none';
    ctx.drawImage(applyFilter(small, filter, brightness), 0, 0);
  }, [small, filter, brightness]);
  return <canvas ref={ref} className="review__photo-img" />;
}

/** The customer's print, drawn live with the shared renderer while they choose looks and text. */
export function LivePreview({
  session,
  images,
  photos,
  arrangement,
  pickedSpot,
  onSpotTap,
  onSpotSwap,
  crops,
  onCrop,
  filter,
  brightness,
  values,
  stickers,
  stickerImages,
  stamp,
  selected,
  onSelect,
  onChange
}: {
  session: StartedSession;
  images: Map<string, Drawable>;
  photos: Map<number, HTMLCanvasElement>;
  arrangement: number[];
  pickedSpot: number | null;
  onSpotTap: (spot: number) => void;
  onSpotSwap: (from: number, to: number) => void;
  crops: PhotoCrop[];
  /** The guest dragged or pinched the photo in the picked spot. */
  onCrop: (photo: number, pan: Pan) => void;
  filter: PhotoFilter;
  brightness: number;
  values: RenderValues;
  stickers: PlacedSticker[];
  stickerImages: StickerImages;
  stamp: StampInfo;
  selected: number | null;
  onSelect: (i: number | null) => void;
  onChange: (i: number, patch: Partial<Pick<PlacedSticker, 'x' | 'y' | 'size' | 'rotation'>>) => void;
}) {
  const fitRef = useRef(1);
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const previews = useMemo(() => new Map([...photos].map(([i, c]) => [i, previewCopy(c)] as const)), [photos]);
  const filtered = useMemo(() => {
    const m = new Map<number, Drawable>();
    for (const [i, c] of previews) m.set(i, applyFilter(c, filter, brightness));
    return m;
  }, [previews, filter, brightness]);
  const small = useMemo(() => {
    const m = new Map<number, Drawable>();
    for (const [spot, shot] of slotPhotos(session, arrangement)) {
      const d = filtered.get(shot);
      if (d) m.set(spot, d);
    }
    return m;
  }, [session, arrangement, filtered]);
  const pans = useMemo(() => spotPans(session, arrangement, crops), [session, arrangement, crops]);
  // Dragging a photo on the strip to swap it with another spot.
  const drag = useRef<{ id: number; from: number; x: number; y: number; moved: boolean } | null>(null);
  // The picked photo is moved inside its spot with one finger, and zoomed with two.
  const crop = useRef<{ spot: number; pts: Map<number, { x: number; y: number }>; moved: boolean; start: { d: number; zoom: number } | null } | null>(null);
  const livePans = useRef(pans);
  livePans.current = pans;
  const [dragOver, setDragOver] = useState<{ from: number; to: number | null } | null>(null);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The print without its stickers. It is kept, so moving a sticker doesn't draw the photos and artwork again each time.
  const base = useMemo(() => {
    if (!boxSize.w) return null;
    const layout = session.template.layout;
    const dpr = window.devicePixelRatio || 1;
    const full = canvasSize(layout, { scale: 1, includeBleed: false });
    const fit = Math.min(boxSize.w / full.width, boxSize.h / full.height);
    const canvas = renderToCanvas(layout, { scale: fit * dpr, includeBleed: false, images, photos: small, pans, values });
    return { canvas, fit, dpr };
  }, [session, images, small, pans, values, boxSize]);
  useLayoutEffect(() => {
    const c = ref.current;
    const layout = session.template.layout;
    if (!c || !base) return;
    const { canvas: size, fit, dpr } = base;
    if (c.width !== size.width) c.width = size.width;
    if (c.height !== size.height) c.height = size.height;
    c.style.width = `${size.width / dpr}px`;
    c.style.height = `${size.height / dpr}px`;
    fitRef.current = fit;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(size, 0, 0);
    // Outline the picked spot, and while dragging the photo being moved and where it would go.
    const outline = (spot: number, color: string, dashed: boolean) => {
      for (const l of layout.layers) {
        if (l.type !== 'photo' || l.captureIndex !== spot) continue;
        const k = fit * dpr;
        ctx.save();
        ctx.lineWidth = Math.max(3, 5 * dpr);
        ctx.strokeStyle = color;
        if (dashed) ctx.setLineDash([12 * dpr, 8 * dpr]);
        ctx.strokeRect(l.x * k, l.y * k, l.w * k, l.h * k);
        ctx.restore();
      }
    };
    if (dragOver) {
      outline(dragOver.from, '#ec2a6f', true);
      if (dragOver.to !== null && dragOver.to !== dragOver.from) outline(dragOver.to, '#0a9c98', false);
    } else if (pickedSpot !== null) outline(pickedSpot, '#ec2a6f', false);
    drawStickers(ctx, layout, stickers, { scale: fit * dpr, includeBleed: false, images: stickerImages, stamp, selected, quick: true });
  }, [session, base, stickers, stickerImages, stamp, selected, pickedSpot, dragOver]);

  const g = useStickerGestures({ canvas: ref, fit: fitRef, layout: session.template.layout, stickers, selected, onSelect, onChange });
  const toTemplate = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fitRef.current, y: (e.clientY - r.top) / fitRef.current };
  };
  const setPan = (spot: number, change: (p: Pan, l: PhotoLayer, photo: { width: number; height: number }) => Pan) => {
    const l = session.template.layout.layers.find((x): x is PhotoLayer => x.type === 'photo' && x.captureIndex === spot);
    const shot = slotPhotos(session, arrangement).get(spot);
    const photo = shot ? photos.get(shot) : undefined;
    if (!l || !shot || !photo) return;
    const next = change(livePans.current.get(spot) ?? { zoom: 1, x: 0, y: 0 }, l, photo);
    livePans.current = new Map(livePans.current).set(spot, next);
    onCrop(shot, next);
  };
  const zoomTo = (spot: number, zoom: number) => setPan(spot, (p) => ({ ...p, zoom: Math.max(1, Math.min(MAX_ZOOM, zoom)) }));
  const spread = (pts: Map<number, { x: number; y: number }>) => {
    const [a, b] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  };
  const cropDown = (e: React.PointerEvent<HTMLDivElement>, spot: number) => {
    const c = (crop.current ??= { spot, pts: new Map(), moved: false, start: null });
    c.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (c.pts.size === 2) c.start = { d: spread(c.pts), zoom: livePans.current.get(spot)?.zoom ?? 1 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore: dragging still works without capture
    }
  };
  const cropMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const c = crop.current!;
    const last = c.pts.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    if (!c.moved && Math.hypot(dx, dy) < 8) return;
    c.moved = true;
    c.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (c.start && c.pts.size === 2) zoomTo(c.spot, (c.start.zoom * spread(c.pts)) / c.start.d);
    else if (c.pts.size === 1) setPan(c.spot, (p, l, photo) => movePan(photo.width, photo.height, l.w, l.h, p, dx / fitRef.current, dy / fitRef.current, l.fit));
  };
  const cropUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const c = crop.current!;
    c.pts.delete(e.pointerId);
    c.start = null;
    if (c.pts.size > 0) return;
    crop.current = null;
    if (!c.moved && e.type === 'pointerup') onSpotTap(c.spot);
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    // Stickers come first: a selected sticker, a sticker under the finger, or a second finger (pinch).
    if (crop.current) return cropDown(e, crop.current.spot);
    // A second finger while holding a photo: zoom that photo.
    if (drag.current && !drag.current.moved && drag.current.id !== e.pointerId) {
      const d = drag.current;
      drag.current = null;
      if (pickedSpot !== d.from) onSpotTap(d.from);
      crop.current = { spot: d.from, pts: new Map([[d.id, { x: d.x, y: d.y }]]), moved: true, start: null };
      return cropDown(e, d.from);
    }
    if (ref.current && e.isPrimary && selected === null && !drag.current) {
      const p = toTemplate(e);
      const spot = hitSticker(stickers, p.x, p.y) < 0 ? spotAt(session.template.layout, p.x, p.y) : null;
      if (spot !== null && spot === pickedSpot) return cropDown(e, spot);
      if (spot !== null) {
        drag.current = { id: e.pointerId, from: spot, x: e.clientX, y: e.clientY, moved: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore: the tap still works without capture
        }
        return;
      }
    }
    if (drag.current) return;
    g.onPointerDown(e);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (crop.current) return cropMove(e);
    const d = drag.current;
    if (!d) return g.onPointerMove(e);
    if (d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) d.moved = true;
    if (d.moved) {
      const p = toTemplate(e);
      const to = spotAt(session.template.layout, p.x, p.y);
      setDragOver((o) => (o && o.to === to ? o : { from: d.from, to }));
    }
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    if (crop.current) return cropUp(e);
    const d = drag.current;
    if (!d) return g.onPointerUp(e);
    if (d.id !== e.pointerId) return;
    drag.current = null;
    setDragOver(null);
    const p = toTemplate(e);
    const to = spotAt(session.template.layout, p.x, p.y);
    if (!d.moved) onSpotTap(d.from);
    else if (to !== null && to !== d.from) onSpotSwap(d.from, to);
  };
  return (
    <div
      ref={box}
      className="livepreview"
      style={{ touchAction: 'none' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(e) => {
        if (crop.current) cropUp(e);
        else if (drag.current) {
          drag.current = null;
          setDragOver(null);
        } else g.onPointerUp(e);
      }}
      onWheel={(e) => {
        if (selected === null && pickedSpot !== null) zoomTo(pickedSpot, (livePans.current.get(pickedSpot)?.zoom ?? 1) * Math.pow(1.0015, -e.deltaY));
        else g.onWheel(e);
      }}
    >
      <canvas
        ref={ref}
        aria-label="Preview of your print"
        data-arrangement={arrangement.join(',')}
        data-spots={JSON.stringify(
          session.template.captureOrder.map((spot) => {
            const l = session.template.layout.layers.find((x): x is PhotoLayer => x.type === 'photo' && x.captureIndex === spot)!;
            const L = session.template.layout;
            return { spot, cx: (l.x + l.w / 2) / L.widthPx, cy: (l.y + l.h / 2) / L.heightPx };
          })
        )}
        data-crops={JSON.stringify(crops)}
        data-sticker-count={stickers.length}
        data-selected-sticker={selected !== null && stickers[selected] ? JSON.stringify({ ...stickers[selected], fit: fitRef.current }) : undefined}
      />
    </div>
  );
}
