// A redraw that waits for the finger. The dock, the drawers, the character sheet and the Prep
// pages rebuild their content when the table syncs; a press that straddles such a rebuild would
// lift off a button that is no longer there, and the tap would be lost. So a redraw asked for
// while a pointer is down inside the element runs once, after the press (and its click).

export interface Press {
  /** Is a pointer down inside the element right now? */
  readonly down: boolean;
  /** Run `fn` now, or once the press is over (several asks while pressed run it once). */
  after(fn: () => void): void;
}

export function watchPress(el: HTMLElement): Press {
  let down = false, x = 0, y = 0, due: (() => void) | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    down = false;
    const fn = due;
    due = null;
    fn?.();
  };
  el.addEventListener('pointerdown', (e) => { clearTimeout(timer); down = true; x = e.clientX; y = e.clientY; }, { capture: true, passive: true });
  // The click follows the release of a tap; it is waited for, a little, so that what it does lands on the nodes it was
  // meant for. A press that travelled was a drag (a scroll, a row carried): no click is coming, only its own pointerup handlers.
  const up = (e: PointerEvent) => {
    if (!down) return;
    clearTimeout(timer);
    timer = setTimeout(flush, e.type === 'pointercancel' || Math.hypot(e.clientX - x, e.clientY - y) > 10 ? 0 : 400);
  };
  addEventListener('pointerup', up, { capture: true, passive: true });
  addEventListener('pointercancel', up, { capture: true, passive: true });
  // The click of a tap: the button's own handler has run (the window is the last stop on its way up), so the held redraw
  // runs now, in the same task. A timer here would let a busy page show what the tap changed only some time after it.
  addEventListener('click', () => { if (down) flush(); });
  return {
    get down() { return down; },
    after(fn) { if (down) due = fn; else fn(); },
  };
}

/** `redraw` as it should be called on a sync: at once, or held back until the press inside `el` is over. */
export function heldWhilePressed(el: HTMLElement, redraw: () => void): () => void {
  const press = watchPress(el);
  return () => press.after(redraw);
}
