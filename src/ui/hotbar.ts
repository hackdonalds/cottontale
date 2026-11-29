// The rail of the chrome: while a brush is in hand, a slim column of pictures on the thumb's
// edge of the table (beside the dock's rail on a phone held sideways), so building never hides
// the scene under a library. At its head, which kind of piece it carries (a tap moves on to the
// next: ground, walls, things, figures); then the pinned pieces and the ones used last; then,
// under a line, the pieces of that kind. A tap takes one in hand. It is not a second dock: no
// labels, and it is only there while it is useful — gone when the brush is put down and when a
// drawer is open. The full library (the piece in hand, in the dock) is for searching. What it
// shows is decided in ui/library.ts (`hotbarKeys`, `railShelf`).

import './hotbar.css';
import * as registry from '../registry';
import { armKey, CAT_ICONS, CAT_NAMES, catKeys, catOf, favourites, libraryShelves, RAIL_CATS, recents, type Ctx, type RailCat } from './buildSheets';
import { esc, h, ico } from './dom';
import { face, nameOf } from './face';
import { hotbarKeys, railShelf, steady } from './library';

export interface Hotbar { render(): void; el: HTMLElement }

export function mountHotbar(root: HTMLElement, { s, drawer }: Ctx): Hotbar {
  const el = h('div', { class: 'hotbar', role: 'toolbar', 'aria-label': 'Pieces at hand', hidden: true });
  root.append(el);
  /** The kind of piece the rail carries: the kind of the piece in hand, until a tap on its head picks another. */
  let cat: RailCat = 'things', chosen = false, handWas: string | null = null;
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.cat) {
      cat = RAIL_CATS[(RAIL_CATS.indexOf(cat) + 1) % RAIL_CATS.length];
      chosen = true;
      el.scrollTop = el.scrollLeft = 0;
      render();
      return;
    }
    if (b.dataset.key) armKey(s, b.dataset.key);
  };

  let shown: readonly string[] = [], drawn = '';
  function render(): void {
    // Pieces at hand are for placing pieces: Land and Erase have nothing to pick from.
    const b = s.board.brush, placing = s.board.tool === 'mini' || !['raise', 'lower', 'level', 'paint', 'grow', 'erase'].includes(b);
    const up = s.armed() && placing && drawer.id === null;
    el.hidden = !up;
    if (!up) { shown = []; chosen = false; return; }
    const keys = hotbarKeys(favourites(), recents(), (k) => nameOf(k) !== null), shelves = libraryShelves(s);
    // Taking a piece from the rail makes it the most recent one: the rail keeps its order all the same, so nothing moves under the thumb.
    shown = steady(shown, keys);
    const hand = s.inHand().key, pinned = new Set(favourites());
    // A new piece in hand from elsewhere (the library, the dock) brings its own kind along.
    if (hand !== handWas) { handWas = hand; const c = hand && catOf(shelves, hand); if (c && !chosen) cat = c; }
    const rest = railShelf(shown, catKeys(shelves, cat));
    const tile = (k: string, cls: string) => {
      const name = esc(nameOf(k)!);
      return `<button type="button" data-key="${esc(k)}" class="hb${cls}${k === hand ? ' on' : ''}${pinned.has(k) ? ' fav' : ''}" title="${name}" aria-label="${name}" aria-pressed="${k === hand}">${face(k)}</button>`;
    };
    const next = RAIL_CATS[(RAIL_CATS.indexOf(cat) + 1) % RAIL_CATS.length];
    const html = `<button type="button" class="hb cat" data-cat="${cat}" title="${CAT_NAMES[cat]} — tap for ${CAT_NAMES[next].toLowerCase()}" aria-label="${CAT_NAMES[cat]}: show ${CAT_NAMES[next].toLowerCase()}">${ico(CAT_ICONS[cat])}</button>`
      + shown.map((k) => tile(k, '')).join('') + (shown.length && rest.length ? '<hr>' : '') + rest.map((k) => tile(k, ' shelf')).join('');
    if (html === drawn) return;
    drawn = html;
    el.innerHTML = html;
    // The piece in hand is in view (the rail scrolls along its length).
    const on = el.querySelector<HTMLElement>('.on');
    if (!on) return;
    if (on.offsetLeft < el.scrollLeft || on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = on.offsetLeft - 2;
    if (on.offsetTop < el.scrollTop || on.offsetTop + on.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = on.offsetTop - 2;
  }
  // Packs come and go, and their pictures arrive late.
  registry.onRegistry(render);
  s.packs.onPacks(render);
  return { render, el };
}
