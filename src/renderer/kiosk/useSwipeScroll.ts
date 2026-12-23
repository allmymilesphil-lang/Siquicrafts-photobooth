import { useEffect } from 'react';

/** How far a finger moves before a tap becomes a swipe, in CSS pixels. */
const SWIPE_PX = 10;

/**
 * Lets guests swipe long lists when the touchscreen reaches the booth as a mouse, which is what touch drivers on a Mac
 * send. Real touches already scroll by themselves, and are left alone.
 */
export function useSwipeScroll() {
  useEffect(() => {
    let swipe: { el: HTMLElement; id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
    let swallowClick = false;
    const scrolls = (el: HTMLElement) => {
      const s = getComputedStyle(el);
      return (/auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) || (/auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1);
    };
    const down = (e: PointerEvent) => {
      swallowClick = false;
      swipe = null;
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      let el = e.target instanceof HTMLElement || e.target instanceof SVGElement ? (e.target as HTMLElement) : null;
      if (!el || el.closest('input')) return;
      while (el && !scrolls(el)) el = el.parentElement;
      if (el) swipe = { el, id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      const dx = e.clientX - swipe.x;
      const dy = e.clientY - swipe.y;
      if (!swipe.moved && Math.hypot(dx, dy) < SWIPE_PX) return;
      if (!swipe.moved) {
        swipe.moved = true;
        // Snapping would pull the list back under the finger.
        swipe.el.style.scrollSnapType = 'none';
      }
      swipe.el.scrollLeft = swipe.left - dx;
      swipe.el.scrollTop = swipe.top - dy;
    };
    const up = (e: PointerEvent) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      if (swipe.moved) {
        swipe.el.style.scrollSnapType = '';
        // The finger ends on a button: that was a swipe, not a tap.
        swallowClick = e.type === 'pointerup';
        setTimeout(() => (swallowClick = false), 0);
      }
      swipe = null;
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    // Otherwise pulling a picture starts dragging a copy of it.
    const noDrag = (e: DragEvent) => e.preventDefault();
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('click', click, true);
    window.addEventListener('dragstart', noDrag);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('click', click, true);
      window.removeEventListener('dragstart', noDrag);
    };
  }, []);
}
