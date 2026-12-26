import { type PointerEvent, useCallback, useEffect, useRef, useState } from 'react';

/** Long enough that a pointer only brushing the edge opens nothing. */
const OPEN_DELAY_MS = 100;
/** Long enough to come back after sliding off the sidebar by mistake. */
const CLOSE_DELAY_MS = 400;

/** Hover intent for a sidebar that opens wide from its icon rail. Esc closes it at once. */
export function useEdgeReveal() {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>(undefined);

  const settle = useCallback((next: boolean, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), delay);
  }, []);

  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      settle(false, 0);
      // Focus from the keyboard also holds the sidebar open, so it is released too.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.closest('[data-sidebar]')) focused.blur();
    };
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.clearTimeout(timer.current);
    };
  }, [settle]);

  return {
    open,
    hover: {
      onPointerEnter: (event: PointerEvent) => {
        // A held button is a drag or a text selection, not a request for the menu.
        if (event.pointerType === 'touch' || event.buttons) return;
        settle(true, open ? 0 : OPEN_DELAY_MS);
      },
      onPointerLeave: (event: PointerEvent) => {
        // Going past the left side of the window is overshooting, not leaving.
        if (event.pointerType === 'touch' || event.clientX <= 0) return;
        // A clicked link keeps the focus, and the next key press would show it and hold the
        // sidebar open. A mouse that leaves has finished with the menu, so the focus goes too.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && event.currentTarget.contains(focused)) focused.blur();
        settle(false, CLOSE_DELAY_MS);
      },
    },
  };
}
