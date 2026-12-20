import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Layer, TemplateLayout } from '@shared/schemas/template';
import { snap } from '@shared/render/geometry';
import { canvasSize, drawLayout, ensureFonts, loadLayoutImages, type Drawable } from '../../rendering/renderTemplate';

export interface StageProps {
  layout: TemplateLayout;
  assetUrls: Record<string, string>;
  zoom: number;
  showGrid: boolean;
  showGuides: boolean;
  snapping: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Live update during a drag (not recorded in history). */
  onPreview: (layers: Layer[]) => void;
  /** Final update at the end of a drag (one history step). */
  onCommit: (layers: Layer[]) => void;
}

type Drag =
  | { kind: 'move'; id: string; startX: number; startY: number; orig: Layer }
  | { kind: 'resize'; id: string; corner: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; orig: Layer; keepRatio: boolean }
  | { kind: 'rotate'; id: string; orig: Layer; cx: number; cy: number };

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Editor canvas. Pixels are drawn by the shared renderer (same code as the print export);
 * selection boxes and handles are HTML elements on top, in template coordinates × scale.
 */
export function EditorStage(p: StageProps) {
  const { layout, zoom } = p;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [images, setImages] = useState<Map<string, Drawable>>(new Map());
  const [fontsReady, setFontsReady] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const b = layout.bleedPx;
  const scale = zoom;
  const size = canvasSize(layout, { scale, includeBleed: true });

  const imageKey = layout.layers.filter((l) => l.type === 'image').map((l) => (l as { assetId: string }).assetId).join(',') + Object.keys(p.assetUrls).join(',');
  useEffect(() => {
    let alive = true;
    void loadLayoutImages(layout, p.assetUrls).then((m) => alive && setImages(m));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey]);

  const fontKey = layout.layers.filter((l) => l.type === 'text').map((l) => (l as { fontFamily: string; fontWeight: number }).fontFamily + l.type).join(',');
  useEffect(() => {
    void ensureFonts(layout).then(() => setFontsReady((n) => n + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontKey]);

  useLayoutEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.width * dpr);
    c.height = Math.round(size.height * dpr);
    const ctx = c.getContext('2d')!;
    drawLayout(ctx, layout, { scale: scale * dpr, includeBleed: true, images, labelPlaceholders: true });
    // Grid every 5 mm
    if (p.showGrid) {
      const step = (5 / 25.4) * layout.dpi * scale * dpr;
      ctx.save();
      ctx.strokeStyle = 'rgba(2, 126, 167, 0.12)';
      ctx.lineWidth = 1;
      for (let x = b * scale * dpr; x < c.width; x += step) {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, c.height);
        ctx.stroke();
      }
      for (let y = b * scale * dpr; y < c.height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(c.width, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [layout, images, scale, size.width, size.height, p.showGrid, fontsReady, b]);

  const toTemplate = (clientX: number, clientY: number) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: (clientX - r.left) / scale - b, y: (clientY - r.top) / scale - b };
  };

  const snapTargets = useMemo(() => {
    const xs = [0, layout.widthPx / 2, layout.widthPx, layout.safePx, layout.widthPx - layout.safePx];
    const ys = [0, layout.heightPx / 2, layout.heightPx, layout.safePx, layout.heightPx - layout.safePx];
    for (const l of layout.layers) {
      if (drag && l.id === drag.id) continue;
      if (!l.visible || l.rotation) continue;
      xs.push(l.x, l.x + l.w / 2, l.x + l.w);
      ys.push(l.y, l.y + l.h / 2, l.y + l.h);
    }
    return { xs, ys };
  }, [layout, drag]);

  const update = (id: string, patch: Partial<Layer>) => layout.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l));

  const onPointerMove = (e: RPointerEvent) => {
    if (!drag) return;
    const pt = toTemplate(e.clientX, e.clientY);
    const o = drag.orig;
    if (drag.kind === 'move') {
      let x = Math.round(o.x + pt.x - drag.startX);
      let y = Math.round(o.y + pt.y - drag.startY);
      let gx: number | null = null;
      let gy: number | null = null;
      if (p.snapping && !e.altKey && !o.rotation) {
        const th = 8 / scale;
        for (const off of [0, o.w / 2, o.w]) {
          const s = snap(x + off, snapTargets.xs, th);
          if (s.guide !== null) {
            x = Math.round(s.value - off);
            gx = s.guide;
            break;
          }
        }
        for (const off of [0, o.h / 2, o.h]) {
          const s = snap(y + off, snapTargets.ys, th);
          if (s.guide !== null) {
            y = Math.round(s.value - off);
            gy = s.guide;
            break;
          }
        }
      }
      setGuides({ x: gx, y: gy });
      p.onPreview(update(drag.id, { x, y }));
    } else if (drag.kind === 'resize') {
      // Work in the layer's rotated frame so resizing feels right at any angle.
      const sx = drag.corner.includes('e') ? 1 : -1;
      const sy = drag.corner.includes('s') ? 1 : -1;
      const cos = Math.cos(rad(o.rotation));
      const sin = Math.sin(rad(o.rotation));
      const cx = o.x + o.w / 2;
      const cy = o.y + o.h / 2;
      // Fixed (opposite) corner in template space
      const ax = cx + (-sx * o.w) / 2 * cos - (-sy * o.h) / 2 * sin;
      const ay = cy + (-sx * o.w) / 2 * sin + (-sy * o.h) / 2 * cos;
      const dx = pt.x - ax;
      const dy = pt.y - ay;
      let w = Math.max(8, sx * (dx * cos + dy * sin));
      let h = Math.max(8, sy * (-dx * sin + dy * cos));
      if (drag.keepRatio || e.shiftKey) {
        const ratio = o.w / o.h;
        if (w / h > ratio) h = w / ratio;
        else w = h * ratio;
      }
      const ncx = ax + (sx * w) / 2 * cos - (sy * h) / 2 * sin;
      const ncy = ay + (sx * w) / 2 * sin + (sy * h) / 2 * cos;
      p.onPreview(update(drag.id, { w: Math.round(w), h: Math.round(h), x: Math.round(ncx - w / 2), y: Math.round(ncy - h / 2) }));
    } else {
      let angle = (Math.atan2(pt.y - drag.cy, pt.x - drag.cx) * 180) / Math.PI + 90;
      if (angle > 180) angle -= 360;
      if (e.shiftKey) angle = Math.round(angle / 15) * 15;
      else for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(angle - s) < 3) angle = s;
      p.onPreview(update(drag.id, { rotation: Math.round(angle * 10) / 10 }));
    }
  };

  const endDrag = () => {
    if (drag) p.onCommit(layout.layers);
    setDrag(null);
    setGuides({ x: null, y: null });
  };

  const startMove = (e: RPointerEvent, l: Layer) => {
    e.stopPropagation();
    p.onSelect(l.id);
    if (l.locked || e.button !== 0) return;
    overlayRef.current?.setPointerCapture(e.pointerId);
    const pt = toTemplate(e.clientX, e.clientY);
    setDrag({ kind: 'move', id: l.id, startX: pt.x, startY: pt.y, orig: l });
  };

  const startResize = (e: RPointerEvent, l: Layer, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    e.stopPropagation();
    overlayRef.current?.setPointerCapture(e.pointerId);
    const pt = toTemplate(e.clientX, e.clientY);
    setDrag({ kind: 'resize', id: l.id, corner, startX: pt.x, startY: pt.y, orig: l, keepRatio: false });
  };

  const startRotate = (e: RPointerEvent, l: Layer) => {
    e.stopPropagation();
    overlayRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'rotate', id: l.id, orig: l, cx: l.x + l.w / 2, cy: l.y + l.h / 2 });
  };

  const box = (l: Layer) => ({
    left: (l.x + b) * scale,
    top: (l.y + b) * scale,
    width: l.w * scale,
    height: l.h * scale,
    transform: `rotate(${l.rotation}deg)`
  });

  const selected = layout.layers.find((l) => l.id === p.selectedId);

  return (
    <div className="stage" style={{ width: size.width, height: size.height }}>
      <canvas ref={canvasRef} style={{ width: size.width, height: size.height }} className="stage__canvas" aria-label="Template canvas" />
      {p.showGuides && (
        <div className="stage__guides" aria-hidden>
          {b > 0 && <div className="guide-trim" style={{ left: b * scale, top: b * scale, width: layout.widthPx * scale, height: layout.heightPx * scale }} />}
          {layout.safePx > 0 && (
            <div
              className="guide-safe"
              style={{
                left: (b + layout.safePx) * scale,
                top: (b + layout.safePx) * scale,
                width: (layout.widthPx - 2 * layout.safePx) * scale,
                height: (layout.heightPx - 2 * layout.safePx) * scale
              }}
            />
          )}
        </div>
      )}
      <div
        ref={overlayRef}
        className={`stage__overlay${drag ? ' is-dragging' : ''}`}
        onPointerDown={() => p.onSelect(null)}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {layout.layers.map((l) =>
          l.visible ? (
            <div
              key={l.id}
              className={`hit${l.id === p.selectedId ? ' is-selected' : ''}${l.locked ? ' is-locked' : ''}`}
              style={box(l)}
              onPointerDown={(e) => startMove(e, l)}
              data-layer={l.name}
              title={l.name}
            />
          ) : null
        )}
        {selected && selected.visible && (
          <div className="sel" style={box(selected)}>
            {!selected.locked && (
              <>
                {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
                  <span key={c} className={`sel__handle sel__handle--${c}`} onPointerDown={(e) => startResize(e, selected, c)} aria-label={`Resize ${c}`} />
                ))}
                <span className="sel__rotate" onPointerDown={(e) => startRotate(e, selected)} aria-label="Rotate" />
              </>
            )}
          </div>
        )}
        {guides.x !== null && <div className="snap-line snap-line--v" style={{ left: (guides.x + b) * scale }} />}
        {guides.y !== null && <div className="snap-line snap-line--h" style={{ top: (guides.y + b) * scale }} />}
      </div>
    </div>
  );
}
