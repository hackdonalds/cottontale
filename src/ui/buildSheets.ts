// What Build's tools open: the library of pieces (Place: one search over everything, rooms and
// scatters and the copied area among them), what Paint lays down, and More for a selection.
// Each is a drawer that arms a brush and gets out of the way: the dock then shows what is in
// hand, until Done. A whole new scene is not a tool: it is in the Menu (`sceneSheet`).

import { BLOCKS, BLOCK_SHELVES, MINI_SHELVES, PROP_SHELVES } from '../catalog';
import { roomName } from '../gen';
import { LOOSE } from '../loose';
import * as registry from '../registry';
import { ls, type Session } from '../session';
import { btn, esc, h, ico } from './dom';
import type { Drawer, DrawerOpts } from './drawer';
import { face, nameOf } from './face';
import { MAX_FAVS, pushRecent, searchPieces, toggleFav } from './library';
import type { Notice } from './notice';

export interface Ctx { s: Session; drawer: Drawer; notice: Notice }
type Cat = 'all' | 'ground' | 'walls' | 'things' | 'figures';
export type Shelf = { name: string; cat: Cat; keys: string[] };

const RECENT = 'recent2', FAVS = 'favs2';
const readList = (name: string, max: number): string[] => { try { const v = JSON.parse(ls.get(name) ?? '[]'); return Array.isArray(v) ? v.filter((k) => typeof k === 'string').slice(0, max) : []; } catch { return []; } };
const readRecent = (): string[] => readList(RECENT, 12);
/** The pieces used last on this device, newest first. They may name pieces this table does not have. */
export const recents = readRecent;
/** The pieces pinned on this device, in the order they were pinned. They may name pieces this table does not have. */
export const favourites = (): string[] => readList(FAVS, MAX_FAVS);
/** Pin a piece, or take the pin off. */
export function pinPiece(key: string): void { ls.set(FAVS, JSON.stringify(toggleFav(favourites(), key))); }
/** A piece went into the hand: it leads the recents. */
export function usedPiece(key: string): void { ls.set(RECENT, JSON.stringify(pushRecent(readRecent(), key, 12))); }
/** The piece used last, if this table still has it. */
export const lastPiece = (): string | null => readRecent().find((k) => nameOf(k) !== null) ?? null;

/** Take a piece in hand by its key (`b_grass`, `p_barrel`, `m_knight`). */
export function armKey(s: Session, key: string): void {
  if (nameOf(key) === null) return;
  const id = key.slice(2);
  if (id === 'paste' && key[0] === 't' && !s.board.slab) return;
  usedPiece(key);
  if (key[0] === 'm') s.armMini(id);
  else if (key[0] !== 't') s.arm(id);
  else if (id === 'room' || id === 'timber') { s.board.roomTimber = id === 'timber'; s.arm('room'); }
  else if (id.startsWith('pour_')) { s.scatter.kind = id.slice(5); s.arm('pour'); }
  else s.arm(id);
}

/** Every shelf of the library, in order: pins, recents, the theme's own, then Ground, Walls and doors, the things, the figures. Shelves with nothing on them are left out. */
export function libraryShelves(s: Session): Shelf[] {
  const keys = (kind: string, ids: string[] = []) => ids.map((id) => `${kind}_${id}`).filter((k) => nameOf(k) !== null);
  const t = s.gameTheme(), own = (sh: Record<string, string[]>) => { const n = Object.keys(sh), mine = (x: string) => sh[x].length > 0 && sh[x].every((id) => id.includes(':')); return [...n.filter(mine), ...n.filter((x) => !mine(x))]; };
  const copied = !!s.board.slab, has = (k: string) => nameOf(k) !== null && (k !== 't_paste' || copied);
  const list: Shelf[] = [
    ...(copied ? [{ name: 'Copied', cat: 'all' as Cat, keys: ['t_paste'] }] : []),
    { name: 'Favourites', cat: 'all', keys: favourites().filter(has) },
    { name: 'Recent', cat: 'all', keys: readRecent().filter(has) },
    ...(t ? [{ name: `${t.icon} ${t.name}`, cat: 'all' as Cat, keys: [...keys('b', t.pieces.blocks), ...keys('p', t.pieces.props), ...keys('m', t.pieces.minis)] }] : []),
    { name: 'Ground', cat: 'ground', keys: keys('b', BLOCK_SHELVES.Terrain) },
    { name: 'Rooms', cat: 'walls', keys: ['t_room', 't_timber'] },
    { name: 'Walls and doors', cat: 'walls', keys: [...keys('p', PROP_SHELVES.Structures), ...keys('b', BLOCK_SHELVES.Building)] },
    ...own(PROP_SHELVES).filter((n) => n !== 'Structures').map((n): Shelf => ({ name: n, cat: 'things', keys: keys('p', PROP_SHELVES[n]) })),
    { name: 'Scattered', cat: 'things', keys: Object.keys(LOOSE).map((id) => `t_pour_${id}`) },
    ...own(MINI_SHELVES).map((n): Shelf => ({ name: n, cat: 'figures', keys: keys('m', MINI_SHELVES[n]) })),
  ];
  return list.filter((x) => x.keys.length);
}

/** The four kinds of piece a rail can show, and what to call them. */
export const RAIL_CATS = ['ground', 'walls', 'things', 'figures'] as const;
export type RailCat = typeof RAIL_CATS[number];
export const CAT_NAMES: Record<RailCat, string> = { ground: 'Ground', walls: 'Walls and doors', things: 'Things', figures: 'Figures' };
export const CAT_ICONS: Record<RailCat, string> = { ground: 'hill', walls: 'wall', things: 'chair', figures: 'pawn' };
/** Which of the four a piece is on (the first shelf that holds it), or null for one no shelf has. */
export function catOf(shelves: readonly Shelf[], key: string): RailCat | null {
  return (shelves.find((x) => x.cat !== 'all' && x.keys.includes(key))?.cat as RailCat | undefined) ?? null;
}
/** Every piece of one kind, each once, in shelf order. */
export const catKeys = (shelves: readonly Shelf[], cat: RailCat): string[] => [...new Set(shelves.filter((x) => x.cat === cat).flatMap((x) => x.keys))];

/** The library: every piece this table has, by shelf, with one search across all of it. `bring` is the way to Import, for whoever may. */
export function piecesSheet({ s, drawer }: Ctx, bring?: () => void): DrawerOpts {
  let q = '', cat: Cat = 'all', pinning = false;
  const shelves = () => libraryShelves(s);
  return {
    title: 'Pieces', height: 'full',
    render(body) {
      const grid = h('div', { class: 'tiles' }), chips = h('div', { class: 'chips' });
      // A tap takes a piece in hand; with the star on, it pins the piece instead (or takes the pin off) and the library stays.
      let pinned = new Set<string>();
      const tap = (key: string) => {
        if (!pinning) { armKey(s, key); return drawer.close(); }
        const was = grid.scrollHeight;
        pinPiece(key);
        fill();
        body.scrollTop += grid.scrollHeight - was; // the shelf of favourites grew or shrank above the finger: what was tapped stays under it
      };
      const tile = (key: string) => h('button', { type: 'button', class: `tile${pinned.has(key) ? ' fav' : ''}`, title: nameOf(key)!, 'data-key': key, html: `${face(key)}<span>${esc(nameOf(key)!)}</span>`, onclick: () => tap(key) });
      const star = h('button', { type: 'button', class: 'pin', html: ico('star'), onclick: () => { pinning = !pinning; fill(); } });
      const fill = () => {
        grid.replaceChildren();
        pinned = new Set(favourites());
        grid.classList.toggle('pinning', pinning);
        star.classList.toggle('on', pinning);
        star.setAttribute('aria-pressed', String(pinning));
        star.title = pinning ? 'Done pinning' : 'Pin favourites: tap pieces to pin them';
        star.setAttribute('aria-label', star.title);
        if (pinning) grid.append(h('p', { class: 'hint', text: 'Tap a piece to pin it, or to take its pin off. Pinned pieces lead the rail at the edge of the table.' }));
        const all = shelves();
        if (q.trim()) {
          const seen = new Set<string>(), items = all.flatMap((x) => x.keys).filter((k) => !seen.has(k) && seen.add(k)).map((key) => ({ key, name: nameOf(key)! }));
          const found = searchPieces(items, q);
          if (!found.length) grid.append(h('p', { class: 'hint', text: `Nothing called “${q.trim()}”.` }));
          for (const f of found) grid.append(tile(f.key));
        } else {
          for (const sh of all) if (cat === 'all' || sh.cat === cat) { grid.append(h('h3', { text: sh.name })); for (const k of sh.keys) grid.append(tile(k)); }
        }
        chips.replaceChildren(...(['all', 'ground', 'walls', 'things', 'figures'] as Cat[]).map((c) => btn({ all: 'All', ground: 'Ground', walls: 'Walls', things: 'Things', figures: 'Figures' }[c], () => { cat = c; q = ''; search.value = ''; fill(); }, { on: !q.trim() && cat === c, cls: 'chip' })));
      };
      const search = h('input', { type: 'search', maxlength: 40, placeholder: 'Search every piece', 'aria-label': 'Search every piece', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: q, oninput: () => { q = search.value; fill(); }, onkeydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') search.blur(); } });
      // Whoever may bring pieces of their own does it from here: Import, and back with the new piece in hand.
      const add = bring && s.full() && btn('Import', bring, { icon: 'open', cls: 'bring', title: 'Import a 3D model, a photo or a picture as a piece' });
      body.append(h('div', { class: 'line' }, search, star, add), chips, grid);
      fill();
    },
  };
}
// Pieces that arrive in a pack show up while the library is open.
export function watchLibrary(drawer: Drawer): void { registry.onRegistry(() => { if (drawer.id === 'pieces') drawer.redraw(); }); }

/** Paint: which ground it lays over the land, or plants grown on it. */
export function paintSheet({ s, drawer }: Ctx, used: (brush: string) => void): DrawerOpts {
  const { board } = s;
  return {
    title: 'Paint with',
    render(body) {
      const take = (brush: string, ground?: string) => () => { if (ground) board.paintWith = ground; used(brush); s.arm(brush); drawer.close(); };
      const grid = h('div', { class: 'tiles' });
      grid.append(h('button', { type: 'button', class: `tile${board.brush === 'grow' ? ' on' : ''}`, html: `<i>🌿</i><span>Plants</span>`, title: 'Grass, flowers and bushes, grown from the ground there', onclick: take('grow') }));
      for (const id of BLOCK_SHELVES.Terrain) {
        if (!BLOCKS[id]) continue;
        const k = `b_${id}`;
        grid.append(h('button', { type: 'button', class: `tile${board.brush === 'paint' && board.paintWith === id ? ' on' : ''}`, html: `${face(k)}<span>${esc(BLOCKS[id].name)}</span>`, onclick: take('paint', id) }));
      }
      body.append(h('p', { class: 'hint', text: 'Paint changes the top of the land and leaves its height.' }), grid);
    },
  };
}

/** A whole new scene: generated, or the starter, or a slab someone shared. It replaces what is there; Undo brings that back. */
export function sceneSheet({ s, drawer, notice }: Ctx): DrawerOpts {
  const { board } = s;
  return {
    title: 'New scene',
    render(body) {
      const row = (...kids: Node[]) => h('div', { class: 'chips' }, ...kids);
      const g = s.gen, presets = g.presets(), cur = g.presetOf(g.opts.theme) ?? presets[0];
      if (cur) {
        body.append(h('p', { class: 'hint', text: 'Building one replaces the scene; Undo brings it back' }));
        body.append(row(...presets.map((p) => btn(p.name, () => { g.opts = { ...g.opts, theme: p.id }; drawer.redraw(); }, { on: p.id === cur.id, cls: 'chip' }))));
        (['size', 'density', 'detail'] as const).forEach((key, i) => {
          const input = h('input', { type: 'range', min: 0, max: 4, step: 1, value: g.opts[key], 'aria-label': cur.sliders[i], oninput: () => { g.opts = { ...g.opts, [key]: +input.value }; } });
          body.append(h('label', { class: 'slider' }, h('span', { text: cur.sliders[i] ?? '' }), input));
        });
        const scene = g.scene();
        body.append(row(
          btn(scene ? 'Build' : 'Build it', () => { g.build({ ...g.opts, theme: cur.id }, g.scene()?.rooms.filter((r) => r.lock) ?? []); drawer.redraw(); }, { cls: 'primary', icon: 'spark' }),
          btn('Another', () => { g.reroll(); drawer.redraw(); }, { icon: 'dice', title: 'Roll the scene again, keeping locked rooms' }),
        ));
        if (scene?.rooms.length) {
          body.append(h('p', { class: 'hint', text: 'Rooms — the dice refurnish one; the lock keeps it when you build another' }));
          scene.rooms.forEach((r, i) => body.append(h('div', { class: 'line' },
            btn(roomName(g.presetFor(scene), r.kind), () => board.lookAt((r.x0 + r.x1 + 1) / 2, 1, (r.z0 + r.z1 + 1) / 2), { cls: 'grow' }),
            btn('', () => { g.refurnish(i); drawer.redraw(); }, { icon: 'dice', title: 'Refurnish this room', disabled: !!r.lock }),
            btn('', () => { g.lockRoom(i, !r.lock); }, { icon: r.lock ? 'lock' : 'unlock', on: !!r.lock, title: r.lock ? 'Locked: unlock this room' : 'Lock this room' }),
          )));
        }
      }
      body.append(row(btn('Starter scene', () => { s.starterScene(); drawer.close(); notice.say('A cottage in a clearing. Undo takes it away.'); }, { icon: 'tree' })));
      body.append(h('p', { class: 'hint', text: 'Someone shared a slab code? Paste it, then place the Copied area' }));
      const code = h('input', { placeholder: 'Paste a slab code here', 'aria-label': 'Paste a slab code', autocomplete: 'off', onchange: () => { if (code.value.trim()) void s.loadSlab(code.value).then((ok) => { if (ok) { drawer.close(); armKey(s, 't_paste'); } }); } });
      body.append(code);
    },
  };
}

/** More, for selected pieces of the scene. */
export function pieceMoreSheet({ s, drawer, notice }: Ctx): DrawerOpts {
  const { board } = s;
  const lift = (dy: number) => () => { if (!board.movePicked([0, dy, 0])) notice.say(dy > 0 ? 'No room above it.' : 'Something is under it.'); };
  return {
    title: 'More', stay: true,
    render(body) {
      const one = board.picked.length === 1 ? board.picked[0] : null;
      body.append(h('div', { class: 'chips' },
        btn('Up a level', lift(1), { icon: 'up' }), btn('Down a level', lift(-1), { icon: 'down' }),
        btn('With the ground', () => s.selectGround(), { icon: 'hill', title: 'Select the ground under these pieces as well' }),
      ));
      body.append(h('div', { class: 'chips' },
        one && btn('Place more', () => { drawer.close(); board.onSample(one); }, { icon: 'pick', title: 'Take this piece in hand to place more of it' }),
        btn('Copy', () => { if (board.slabPicked()) { notice.say('Copied. Place it from Place → Copied, on any board.'); drawer.redraw(); } else notice.say('Too much to copy at once.'); }, { icon: 'copy', title: 'Keep these pieces to place again, here or on another board' }),
        board.slab && btn('Share', () => void s.slabCode().then(async (code) => { if (!code) return; try { if (navigator.share) await navigator.share({ text: code }); else { await navigator.clipboard.writeText(code); notice.say('Slab code copied.'); } } catch { /* dismissed */ } }), { icon: 'link', title: 'Send what was copied as a code' }),
        one && board.glows(one) && btn('Light', () => { const l = board.stepLightOf(one); if (l) notice.say(`Light: ${l}`); }, { icon: 'sun', title: 'Step its light: bright, dim, out' }),
      ));
    },
  };
}
