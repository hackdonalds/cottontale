// Numbers on the table: damage and healing rise from the figure they happened to and fade,
// on every device that can see it — the table's own log, where the eye already is. A short
// DOM label pinned to the figure (no geometry, no material: nothing for the GPU), moved along
// with the view only while one is on screen, so an idle table still does no work at all.
//
// And the moments: a board's name over the scene when the table comes to it, and "Round N"
// across it when a round of a fight begins. Both are words for a moment, and never in the way
// of a touch.

import './floaters.css';

/** Where a figure is on the screen (Board.spotOf): its middle, and how tall it looks, in CSS pixels. */
type SpotOf = (id: string) => { x: number; y: number; size: number } | null;

/** How long a number takes to rise and fade, in ms (floaters.css has the same). */
const RISE_MS = 1400;
/** Numbers on the table at once, at most: a fireball over twenty goblins is a cloud, not a list. */
const MAX_FLOATING = 12;

/** The words of a change of hit points: "−5" for damage, "+3" for healing (a true minus sign). */
export function hitText(by: number): string {
  return by < 0 ? `−${Math.abs(by)}` : `+${by}`;
}

export interface Floaters {
  hit(id: string, by: number): void;
  /** Words across the middle of the table for a moment: a board's name, a new round. */
  title(text: string, small?: string): void;
}

export function mountFloaters(root: HTMLElement, spotOf: SpotOf): Floaters {
  const live: { el: HTMLElement; id: string; born: number; lane: number }[] = [];
  let frame = 0;
  /** Pin every number to its figure while any is up; then stop. */
  function follow(): void {
    frame = 0;
    const now = performance.now();
    for (let i = live.length - 1; i >= 0; i--) {
      const f = live[i];
      if (now - f.born > RISE_MS || !place(f)) { f.el.remove(); live.splice(i, 1); }
    }
    if (live.length) frame = requestAnimationFrame(follow);
  }
  /** Put a number over its figure (a second one on the same figure a little higher, and aside). False: the figure is out of sight. */
  function place(f: { el: HTMLElement; id: string; lane: number }): boolean {
    const spot = spotOf(f.id);
    if (!spot) return false;
    f.el.style.left = `${Math.round(spot.x + (f.lane % 2 ? 14 : -14) * Math.min(1, f.lane))}px`;
    f.el.style.top = `${Math.round(spot.y - spot.size / 2 - 8 - f.lane * 18)}px`;
    return true;
  }
  const card = document.createElement('div');
  card.className = 'title-card';
  card.setAttribute('aria-live', 'polite');
  card.hidden = true;
  root.append(card);
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    hit(id, by) {
      if (!by || !spotOf(id)) return;
      while (live.length >= MAX_FLOATING) live.shift()!.el.remove();
      const el = document.createElement('div');
      el.className = `floater ${by < 0 ? 'hurt' : 'heal'}`;
      el.textContent = hitText(by);
      el.setAttribute('aria-hidden', 'true');
      root.append(el);
      // A second number on the same figure before the first is gone stands a little higher, so both are read.
      const lane = live.filter((f) => f.id === id).length, f = { el, id, born: performance.now(), lane };
      place(f); // where it belongs from its first frame, not at the corner
      live.push(f);
      if (!frame) follow();
    },
    title(text, small) {
      card.replaceChildren(document.createElement('b'));
      card.firstElementChild!.textContent = text;
      if (small) { const s = document.createElement('small'); s.textContent = small; card.prepend(s); }
      card.hidden = false;
      card.classList.remove('show');
      void card.offsetWidth; // start the fade from the beginning
      card.classList.add('show');
      clearTimeout(cardTimer);
      cardTimer = setTimeout(() => { card.classList.remove('show'); card.hidden = true; }, 2200);
    },
  };
}
