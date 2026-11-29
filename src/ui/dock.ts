// The dock: the one piece of chrome that is always there. A single row of at most six slots
// (ui/dockFor.ts decides which), and beside it the Undo / Redo pair, which is only on screen
// while there is something it could do. Nothing here grows: a new state swaps the slots, and
// what a slot opens is a drawer (ui/drawer.ts) that takes the place of the last one.

import { BLOCKS, MINIS, PROPS } from '../catalog';
import { EDGES, type CellVal, type MiniVal } from '../rules';
import { LOOSE, POUR_COUNTS } from '../loose';
import { buzz } from '../haptics';
import { kindOf } from '../pick';
import { armKey, lastPiece, paintSheet, pieceMoreSheet, piecesSheet, type Ctx } from './buildSheets';
import { ico } from './dom';
import { watchPress } from './press';
import { captionFor, dockFor, type DockState, type Slot } from './dockFor';
import { diceSheet, fightSheet, keypadSheet, miniMoreSheet, type Log } from './playSheets';
import type { Prep } from './prep';
import { tableSheet } from './tableSheet';

/** How long the Undo pair stays up in Play after something that can be undone. */
const UNDO_MS = 10_000;
const LAND = new Set(['raise', 'lower', 'level', 'paint', 'grow']);
/** Brushes whose next piece has a facing. */
const turns = (brush: string) => !!PROPS[brush] || ['room', 'paste'].includes(brush);
/** Drawers that are about the selection: they go when it does. */
const ABOUT_SEL = new Set(['more', 'hp']);

export interface Dock { render(): void; el: HTMLElement; caption: HTMLElement }

export function mountDock(root: HTMLElement, ctx: Ctx, log: Log, prep: () => Prep | undefined, own: () => boolean = () => false): Dock {
  const { s, drawer, notice } = ctx;
  const el = document.createElement('nav'), undo = document.createElement('div'), caption = document.createElement('div');
  el.className = 'dock';
  el.setAttribute('aria-label', 'Table');
  undo.className = 'undo';
  undo.innerHTML = `<button data-u="undo" title="Undo" aria-label="Undo">${ico('undo')}</button><button data-u="redo" title="Redo" aria-label="Redo">${ico('redo')}</button>`;
  caption.className = 'caption';
  caption.setAttribute('aria-live', 'polite');
  caption.hidden = true;
  root.append(undo, caption, el);
  const press = watchPress(el); // the slots are never rebuilt from under a finger (src/ui/press.ts)
  const { board, store } = s;

  /** What a tap on the table selected, in words: a fat finger wants to know what it hit. */
  function selName(): string {
    const m = s.sel();
    if (m) return m.n || MINIS[m.k]?.name || 'Figure';
    const keys = board.offered ? [board.offered] : board.picked; // what is on offer to be broken is named like a selection
    if (keys.length !== 1) return keys.length ? `${keys.length} pieces` : '';
    const v = store.get<CellVal & MiniVal>(keys[0]), kind = kindOf(keys[0]);
    if (!v) return '';
    if (kind === 'loose') return LOOSE[v.i]?.name ?? 'Loose piece';
    return BLOCKS[v.i]?.name ?? PROPS[v.i]?.name ?? (EDGES[v.i] ? 'Wall' : 'Piece');
  }

  function state(): DockState {
    const full = s.full(), m = s.sel(), b = board.brush, r = s.ruler();
    return {
      role: s.display ? 'display' : full ? 'gm' : 'player',
      build: s.build(),
      mode: s.mode(),
      sel: board.picked.length ? 'piece' : m ? (s.mine(m) ? 'mini' : 'theirs') : 'none',
      armed: s.armed() ? {
        kind: board.tool === 'build' && LAND.has(b) ? 'land' : board.tool === 'build' && b === 'erase' ? 'erase' : 'piece',
        name: s.inHand().name.slice(0, 10), turns: board.tool === 'build' && turns(b), sampling: board.sampling, size: board.reach * 2 + 1, mini: board.tool === 'mini',
        brush: b === 'grow' ? 'paint' : b, paint: b === 'grow' ? 'Plants' : BLOCKS[board.paintWith]?.name, count: board.tool === 'build' && b === 'pour' ? s.scatter.count : undefined,
      } : undefined,
      area: board.areaPick,
      placing: board.placing,
      hidden: !!m?.h,
      breaking: !!board.offered,
      sheets: !!s.system(),
      own: own(),
      tool: board.tool === 'ruler' ? { ruler: board.rulerMode, blast: r?.m === 'circle' } : board.tool === 'fog' ? { fog: board.fogHide ? 'hide' : 'reveal', asPlayers: s.seeingAsPlayers() } : undefined,
    };
  }

  /** The Land brush used last: Land takes it up again. */
  let landWas = 'raise';
  const land = (brush: string) => () => { drawer.close(); landWas = brush; s.arm(brush); };
  const selected = () => (board.selected ? [board.selected] : []);
  /** The library of pieces. Its Import goes straight to that page of Prep; Back from there is the library again, and a piece placed from there is in hand. */
  const library = (): ReturnType<typeof piecesSheet> => piecesSheet(ctx, () => { drawer.close(); prep()?.open('import', () => { if (s.full() && s.mode() === 'build') drawer.open('pieces', library()); }); });
  const acts: Record<string, () => void> = {
    build: () => { drawer.close(); s.setMode('build'); },
    play: () => { drawer.close(); s.setMode('play'); },
    done: () => { drawer.close(); if (board.offered) board.withdrawOffer(); else if (board.tool === 'ruler' || board.tool === 'fog') s.setTool('move'); else if (s.armed()) s.disarm(); else if (board.areaPick) s.selectArea(false); else s.deselect(); },
    area: () => { drawer.close(); if (board.areaPick) s.selectArea(false); else { if (s.armed()) s.disarm(); s.selectArea(); } },
    // the selection
    move: () => s.place(),
    turn: () => s.turnSel(),
    copy: () => s.copySel(),
    remove: () => { s.removeSel(); notice.say('Removed. Undo brings it back.'); },
    hide: () => s.patch({ h: !s.sel()?.h }),
    more: () => drawer.toggle('more', s.sel() ? miniMoreSheet(ctx) : pieceMoreSheet(ctx)),
    details: () => drawer.toggle('more', miniMoreSheet(ctx)),
    hp: () => drawer.toggle('hp', keypadSheet(ctx, selected)),
    conditions: () => s.openSheet(board.selected),
    sheet: () => s.openSheet(board.selected ?? undefined),
    // the tools of Build
    place: () => { if (board.areaPick) s.selectArea(false); const last = lastPiece(); if (last && drawer.id !== 'pieces') armKey(s, last); drawer.toggle('pieces', library()); }, // the last piece is in hand at once; the library is there to change it
    hand: () => drawer.toggle('pieces', library()),
    land: () => { if (board.areaPick) s.selectArea(false); land(landWas)(); },
    raise: land('raise'), lower: land('lower'), level: land('level'),
    // Paint lays the ground it last laid; tapped again, it asks which.
    paint: () => { if (board.brush === 'paint' || board.brush === 'grow') drawer.toggle('paint', paintSheet(ctx, (b) => { landWas = b; })); else land(landWas === 'grow' ? 'grow' : 'paint')(); },
    erase: () => { drawer.close(); if (board.areaPick) s.selectArea(false); if (s.armed() && board.brush === 'erase') s.disarm(); else s.arm('erase'); }, // a second tap puts it down
    rot: () => { board.rot = (board.rot + 1) % 4; s.touch(); },
    count: () => { s.scatter.count = POUR_COUNTS[(POUR_COUNTS.indexOf(s.scatter.count) + 1) % POUR_COUNTS.length]; s.touch(); },
    size: () => { board.reach = (board.reach + 1) % 3; s.touch(); },
    sample: () => s.sample(!board.sampling),
    // play
    fight: () => drawer.toggle('fight', fightSheet(ctx)),
    dice: () => drawer.toggle('dice', diceSheet(ctx, log)),
    chat: () => drawer.toggle('dice', diceSheet(ctx, log)),
    fog: () => { drawer.close(); s.setTool('fog'); },
    table: () => drawer.toggle('table', tableSheet(ctx, prep, (id) => acts[id]?.())), // its search runs any of these by id
    ruler: () => { drawer.close(); s.setTool('ruler'); },
    line: () => { board.rulerMode = 'line'; s.touch(); },
    circle: () => { board.rulerMode = 'circle'; s.touch(); },
    cone: () => { board.rulerMode = 'cone'; s.touch(); },
    blast: () => s.blastHere(),
    break: () => { buzz(20); board.breakOffered(); },
    fogHide: () => { board.fogHide = true; s.touch(); },
    fogShow: () => { board.fogHide = false; s.touch(); },
    revealAll: () => s.revealAll(),
    asPlayers: () => s.asPlayers(!s.seeingAsPlayers()),
  };
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-slot]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    acts[b.dataset.slot!]?.();
  };
  undo.onclick = (e) => {
    const u = (e.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.u;
    if (u) s.undo(u === 'redo');
  };

  let drawn = '', stamp = board.stamp, until = 0, hideTimer: ReturnType<typeof setTimeout> | undefined, named = '';
  function render(): void {
    const st = state(), slots: Slot[] = dockFor(st);
    const open = drawer.id === 'more' && st.sel !== 'none' ? 'more' : drawer.id === 'dice' ? (st.role === 'gm' ? 'dice' : 'dice chat') : drawer.id ?? '';
    const sig = JSON.stringify(slots) + open;
    const held = sig !== drawn && press.down;
    if (held) press.after(render);
    if (sig !== drawn && !held) {
      drawn = sig;
      el.innerHTML = slots.map((x) => {
        const on = x.on || open.split(' ').includes(x.id) || (x.id === 'hand' && open === 'pieces');
        return `<button data-slot="${x.id}" class="slot${on ? ' on' : ''}"${on ? ' aria-pressed="true"' : ''}${x.off ? ' aria-disabled="true"' : ''}>${ico(x.icon)}<span>${x.label}</span></button>`;
      }).join('');
      el.style.setProperty('--n', String(slots.length));
      el.dataset.state = st.sel !== 'none' ? 'sel' : st.armed ? 'armed' : st.tool || st.breaking ? 'tool' : st.mode;
    }
    // What the next touch does, for as long as the dock is in a state where that is not the usual. A drawer has the place, and says so itself.
    const cap = drawer.id ? '' : captionFor(st);
    if (caption.textContent !== cap) caption.textContent = cap;
    caption.hidden = !cap;
    // Dice in hand, or lines not read yet, show on the Dice slot.
    const dice = el.querySelector<HTMLElement>('[data-slot="dice"]');
    if (dice) { const n = s.dice.count() || (drawer.id === 'dice' ? 0 : log.unread); if (n) dice.dataset.n = String(Math.min(99, n)); else delete dice.dataset.n; }
    // A drawer about the selection goes when the selection does.
    if (drawer.id && ABOUT_SEL.has(drawer.id) && st.sel === 'none') drawer.close();
    // Undo and Redo: always there in Build and with the fog out (a tap there is a whole room); in Play, for a few seconds
    // after something they could take back. Never while seeing as players, which is only a view.
    if (board.stamp !== stamp) { stamp = board.stamp; until = Date.now() + UNDO_MS; }
    const live = board.canUndo || board.canRedo, covered = drawer.id !== null && drawer.el.dataset.h === 'full';
    const fog = board.tool === 'fog';
    undo.hidden = !(live && !covered && !s.seeingAsPlayers() && (st.mode === 'build' || fog || Date.now() < until));
    undo.querySelector<HTMLButtonElement>('[data-u="undo"]')!.disabled = !board.canUndo;
    undo.querySelector<HTMLButtonElement>('[data-u="redo"]')!.disabled = !board.canRedo;
    clearTimeout(hideTimer);
    if (!undo.hidden && st.mode !== 'build' && !fog) hideTimer = setTimeout(render, Math.max(0, until - Date.now()) + 50);
    // Say what was just selected, once.
    const name = selName(), n = board.picked.length, id = `${board.selected ?? ''}|${n}|${board.picked[0] ?? ''}|${board.picked[n - 1] ?? ''}|${board.offered ?? ''}`; // (an area is thousands of keys: its ends name it well enough)
    if (id !== named) { named = id; if (name) notice.say(name, 1600); }
    document.body.dataset.mode = st.mode;
  }
  return { render, el, caption };
}
