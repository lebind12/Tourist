import { useRef, type PointerEvent } from "react";

export function useSwipe(onSwipe: (step: 1 | -1) => void) {
  const start = useRef<{ id: number; x: number; y: number }>(null);
  const suppressClick = useRef(false);

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      suppressClick.current = false;
      start.current = event.button === 0
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const point = start.current;
      start.current = null;
      if (!point || point.id !== event.pointerId) return;
      const x = event.clientX - point.x;
      const y = event.clientY - point.y;
      if (Math.abs(x) >= 45 && Math.abs(x) > Math.abs(y)) {
        suppressClick.current = true;
        onSwipe(x < 0 ? 1 : -1);
      }
    },
    onPointerCancel() { start.current = null; },
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      if (!suppressClick.current || event.detail === 0) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
