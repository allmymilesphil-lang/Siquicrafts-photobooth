import { useRef, type RefObject } from 'react';
import type React from 'react';
import type { PlacedSticker } from '@shared/schemas/session';
import type { TemplateLayout } from '@shared/schemas/template';
import { hitHandle, hitSticker } from './stickers';

type Patch = Partial<Pick<PlacedSticker, 'x' | 'y' | 'size' | 'rotation'>>;

/**
 * Touch and mouse handling for stickers on a print preview. Shared by the booth's "Make it yours" screen and the
 * customer app on the website. Attach the returned handlers to the element around the canvas.
 * `fit` = CSS pixels per template pixel of the drawn canvas.
 */
export function useStickerGestures({
  canvas,
  fit,
  layout,
  stickers,
  selected,
  onSelect,
  onChange
}: {
  canvas: RefObject<HTMLCanvasElement | null>;
  fit: RefObject<number>;
  layout: TemplateLayout;
  stickers: PlacedSticker[];
  selected: number | null;
  onSelect: (i: number | null) => void;
  onChange: (i: number, patch: Patch) => void;
}) {
  /*
   * Sticker gestures (template pixels):
   * - one finger or mouse on a sticker: move it
   * - the round handle on the selected sticker's corner: drag to resize and turn
   * - two fingers anywhere on the preview: pinch to resize, twist to turn, and move together
   * - mouse wheel over the selected sticker: resize
   */
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: 'move'; i: number; dx: number; dy: number }
    | { kind: 'handle'; i: number; start: PlacedSticker; d0: number; a0: number }
    | { kind: 'pinch'; i: number; start: PlacedSticker; d0: number; a0: number; m0: { x: number; y: number } }
    | null
  >(null);
  const live = useRef(stickers);
  live.current = stickers;
  const sel = useRef(selected);
  sel.current = selected;

  const toTemplate = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fit.current, y: (e.clientY - r.top) / fit.current };
  };
  const startPinch = () => {
    const i = sel.current;
    const s = i === null ? undefined : live.current[i];
    if (i === null || !s || pts.current.size < 2) return;
    const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    gesture.current = { kind: 'pinch', i, start: s, d0: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), a0: Math.atan2(b.y - a.y, b.x - a.x), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!canvas.current) return;
    const p = toTemplate(e);
    pts.current.set(e.pointerId, p);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not every pointer can be captured (e.g. one that already ended); the gesture still works.
    }
    if (pts.current.size >= 2) {
      startPinch();
      return;
    }
    const cur = sel.current === null ? undefined : live.current[sel.current];
    if (cur && sel.current !== null && hitHandle(cur, p.x, p.y, fit.current)) {
      gesture.current = { kind: 'handle', i: sel.current, start: cur, d0: Math.max(1, Math.hypot(p.x - cur.x, p.y - cur.y)), a0: Math.atan2(p.y - cur.y, p.x - cur.x) };
      return;
    }
    const i = hitSticker(live.current, p.x, p.y);
    if (i < 0) {
      gesture.current = null;
      // A tap on empty space keeps the selection so a second finger can still pinch it; tap again to let go.
      if (e.pointerType === 'mouse') onSelect(null);
      return;
    }
    const s = live.current[i]!;
    gesture.current = { kind: 'move', i, dx: p.x - s.x, dy: p.y - s.y };
    sel.current = i;
    onSelect(i);
  };
  const onMoveEvt = (e: React.PointerEvent<HTMLElement>) => {
    if (!pts.current.has(e.pointerId) || !canvas.current) return;
    const p = toTemplate(e);
    pts.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    const l = layout;
    const cx = (v: number) => Math.max(0, Math.min(l.widthPx, v));
    const cy = (v: number) => Math.max(0, Math.min(l.heightPx, v));
    if (g.kind === 'move') {
      onChange(g.i, { x: cx(p.x - g.dx), y: cy(p.y - g.dy) });
    } else if (g.kind === 'handle') {
      const d = Math.hypot(p.x - g.start.x, p.y - g.start.y);
      const a = Math.atan2(p.y - g.start.y, p.x - g.start.x);
      onChange(g.i, { size: g.start.size * (d / g.d0), rotation: g.start.rotation + ((a - g.a0) * 180) / Math.PI });
    } else if (pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      onChange(g.i, {
        size: g.start.size * (d / g.d0),
        rotation: g.start.rotation + ((ang - g.a0) * 180) / Math.PI,
        x: cx(g.start.x + m.x - g.m0.x),
        y: cy(g.start.y + m.y - g.m0.y)
      });
    }
  };
  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size >= 2) startPinch();
    else if (pts.current.size === 1 && gesture.current?.kind === 'pinch') {
      // One finger lifted after a pinch: keep moving with the other one.
      const [p] = [...pts.current.values()] as [{ x: number; y: number }];
      const s = live.current[gesture.current.i];
      gesture.current = s ? { kind: 'move', i: gesture.current.i, dx: p.x - s.x, dy: p.y - s.y } : null;
    } else if (pts.current.size === 0) gesture.current = null;
  };
  const onWheel = (e: React.WheelEvent<HTMLElement>) => {
    const i = sel.current;
    const s = i === null ? undefined : live.current[i];
    if (i === null || !s || !canvas.current) return;
    onChange(i, { size: s.size * Math.pow(1.0015, -e.deltaY) });
  };
  return { onPointerDown: onDown, onPointerMove: onMoveEvt, onPointerUp: onUp, onWheel };
}
