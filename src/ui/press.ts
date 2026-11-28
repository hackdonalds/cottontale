// A press is never drawn over. A tap is a pointerdown and a pointerup on the same element, and
// the browser sends no `click` if that element was replaced in between: a redraw that lands
// while a finger is down (the table changed, a peer said hello) would swallow the tap. So a
// redraw that is not the answer to a tap goes through `afterPress`: with a pointer down inside
// what it would replace it waits, and is done once, after the click has been delivered.

/** How long a click may take to follow its pointerup before the wait is given up. */
const CLICK_MS = 100;

const down = new Map<number, Node>(); // pointers that are down, and what they went down on
const lifted = new Set<Node>(); // just let go of: their click is still to come
const due = new Map<unknown, { el: HTMLElement; draw: () => void }>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Is something inside `el` being pressed (or waiting for the click that ends a press)? */
export function pressed(el: HTMLElement): boolean {
  for (const t of down.values()) if (el.contains(t)) return true;
  for (const t of lifted) if (el.contains(t)) return true;
  return false;
}

function flush(): void {
  for (const [key, d] of [...due]) if (!pressed(d.el) && due.delete(key)) d.draw();
}
/** The presses that were waiting for their click are over (it came, or it will not). */
function settle(): void {
  clearTimeout(timer);
  timer = undefined;
  lifted.clear();
  flush();
}

/**
 * Draw `el` again: now, or if something in it is being pressed, once the press is over. Asked
 * several times while it waits, it draws once (the last `draw` given under the same `key`).
 */
export function afterPress(el: HTMLElement, draw: () => void, key: unknown = draw): void {
  if (pressed(el)) { due.set(key, { el, draw }); return; }
  due.delete(key);
  draw();
}

if (typeof addEventListener === 'function') {
  addEventListener('pointerdown', (e) => { if (e.target instanceof Node) down.set(e.pointerId, e.target); }, { capture: true, passive: true });
  addEventListener('pointerup', (e) => {
    const t = down.get(e.pointerId);
    if (!t) return;
    down.delete(e.pointerId);
    lifted.add(t);
    clearTimeout(timer);
    timer = setTimeout(settle, CLICK_MS);
  }, { capture: true, passive: true });
  // A touch the system took back (it became a scroll) has no click coming.
  addEventListener('pointercancel', (e) => { if (down.delete(e.pointerId)) setTimeout(flush); }, { capture: true, passive: true });
  // The click is on its way to its button: what it does may draw at once, and what waited is drawn after it.
  addEventListener('click', () => { if (!lifted.size) return; clearTimeout(timer); lifted.clear(); timer = setTimeout(settle); }, { capture: true });
  // A pointer whose end went elsewhere (another window, the app put away) must not hold a redraw for good.
  addEventListener('blur', () => { down.clear(); settle(); });
}
