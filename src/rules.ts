// Table rules that are pure functions of the shared Store: who is the GM, what
// a player may see and move, and whose turn it is. No rendering in here, so it
// is all unit-testable.
//
// Trust model: everyone at the table holds the same room key, so these rules
// decide what each player's *app* shows and allows. They keep honest players
// from spoiling surprises; they are not a defence against someone who edits
// the code.
import { BLOCKS } from './catalog';
import { GROUND } from './terrain';
import { LIQUID } from './liquid';
import { tagsOf } from './lands';
import type { Store } from './store';

/** `l`: for something that sheds light, how strongly (absent = as modelled, 0 = unlit). */
export interface CellVal { i: string; r?: number; l?: number }
/** The strengths a light can be set to, in the order a tap steps through them. */
export const LIGHT_LEVELS: [level: number, name: string][] = [[1, 'normal'], [2, 'bright'], [0.5, 'dim'], [0, 'out']];
export function nextLight(v: CellVal): CellVal {
  const i = LIGHT_LEVELS.findIndex(([l]) => l === (v.l ?? 1));
  const [level] = LIGHT_LEVELS[(i + 1) % LIGHT_LEVELS.length];
  const { l: _, ...rest } = v;
  return level === 1 ? rest : { ...rest, l: level };
}
export interface MiniVal {
  x: number; y: number; z: number;
  k: string; c: string; n: string; r: number; s: number;
  /** Hit points and their maximum (absent = not tracked). */
  hp?: number; mhp?: number;
  /** Initiative score; minis that have one are in the turn order. */
  ini?: number;
  /** Place among minis with the same initiative, lowest first (absent = 0). Written only when the order is rearranged by hand. */
  io?: number;
  /** Hidden by the GM: players do not see it at all. */
  h?: boolean;
  /** Flying height above the surface it stands over, in cells. */
  e?: number;
  /** Who may move it besides the GM: a player id, '*' for everyone, absent for nobody. */
  o?: string;
  /** Knocked down: drawn lying on its side. */
  d?: boolean;
  /** Up to four free-form stat lines, e.g. "AC 15". */
  st?: string[];
  /** With a game system on the table (`src/system.ts`): what was entered on its sheet, by field id. */
  sv?: Record<string, number | string | boolean>;
  /** The conditions it is under (ids from the system). */
  cn?: string[];
  /** The last few events whose effects were applied to it, so none is applied twice. */
  fx?: string[];
  /** Counts the times it was pushed (a shove, a blast): a figure whose count changed was thrown, not walked (board.ts). */
  pu?: number;
}
export interface Turn { id: string; round: number }

/**
 * Thin walls stand on the edges between cells, not in them: `w:x,y,z,n` is the edge on the
 * low-z side of cell (x, y, z) and `w:x,y,z,w` the one on its low-x side. The far sides of a
 * cell are the near sides of its neighbours, so every edge has exactly one key.
 */
export type Side = 'n' | 'w';
export interface EdgeVal { i: string }
/** What can stand on an edge: `see` lets sight through (a window, a doorway), `timber` is the wooden build. */
export const EDGES: Record<string, { see?: boolean; timber?: boolean }> = {
  wall: {}, wallwin: { see: true }, walldoor: { see: true },
  wallwood: { timber: true }, woodwin: { see: true, timber: true },
};
export const ek = (x: number, y: number, z: number, s: Side) => `w:${x},${y},${z},${s}`;
export function parseEdge(key: string): [x: number, y: number, z: number, s: Side] {
  const p = key.slice(2).split(',');
  return [+p[0], +p[1], +p[2], p[3] as Side];
}
/** The key of the edge between two cells that share a side on level `y`. */
export function edgeBetween(y: number, ax: number, az: number, bx: number, bz: number): string {
  return ax !== bx ? ek(Math.max(ax, bx), y, az, 'w') : ek(ax, y, Math.max(az, bz), 'n');
}
/** The outline of a room, as edge keys with what to stand on each: a doorway in the middle of its high-z side, windows in a rhythm. */
export function roomEdges(x0: number, x1: number, z0: number, z1: number, y: number, timber: boolean): [key: string, piece: string][] {
  const solid = timber ? 'wallwood' : 'wall', win = timber ? 'woodwin' : 'wallwin';
  // Never a window in the end stretch of a wall; spaced evenly about its middle.
  const windowed = (i: number, n: number) => i > 0 && i < n - 1 && (n % 2 ? (i - (n - 1) / 2) % 2 === 0 : i === n / 2 - 1 || i === n / 2);
  const out: [string, string][] = [], w = x1 - x0 + 1, d = z1 - z0 + 1, door = x0 + Math.floor((w - 1) / 2);
  for (let x = x0; x <= x1; x++) {
    out.push([ek(x, y, z0, 'n'), windowed(x - x0, w) ? win : solid]);
    out.push([ek(x, y, z1 + 1, 'n'), x === door ? 'walldoor' : windowed(x - x0, w) && Math.abs(x - door) > 1 ? win : solid]);
  }
  for (let z = z0; z <= z1; z++) {
    out.push([ek(x0, y, z, 'w'), windowed(z - z0, d) ? win : solid]);
    out.push([ek(x1 + 1, y, z, 'w'), windowed(z - z0, d) ? win : solid]);
  }
  return out;
}

/** Short player id used inside the store (prefix of the Nostr public key). */
export const pid = (pubkey: string) => pubkey.slice(0, 10);

export function gms(store: Store): string[] {
  return [...store.keys('gm:')].map((k) => k.slice(3));
}
/**
 * The seat of a table screen (src/ui/display.ts): not a player's id, so it never has powers,
 * not even in free play. It looks on with the whole party: what any player's mini sees, it sees.
 */
export const PARTY = '*party';
/** With no GM the table is free play: everyone can do everything. */
export function fullPowers(store: Store, me: string): boolean {
  const g = gms(store);
  return me !== PARTY && (!g.length || g.includes(me));
}
/** Is this mini one of `me`'s own to see with? For the party: any mini that has an owner who is not a GM. */
function owns(store: Store, me: string, v: MiniVal): boolean {
  if (me === PARTY) return !!v.o && !gms(store).includes(v.o);
  return v.o === me || v.o === '*';
}
/**
 * May this player build: place, change and remove the pieces of the scene? Whoever has full powers may, and so may
 * everyone once the GM has opened building to the table (`set:free`). Nothing else comes with it: fog, hidden minis,
 * secret rolls, line of sight and other players' figures stay the GM's (`fullPowers`, `canControl`).
 */
export function canBuild(store: Store, me: string): boolean {
  return fullPowers(store, me) || store.get('set:free') === true;
}
export const fogged = (store: Store, x: number, z: number) => store.get(`f:${x},${z}`) === true;
export const setting = <T>(store: Store, name: string, fallback: T) => store.get<T>(`set:${name}`) ?? fallback;

export function canControl(store: Store, me: string, v: MiniVal): boolean {
  return fullPowers(store, me) || v.o === me || v.o === '*';
}

/** Does this cell block sight? Solid blocks do; water and other see-through blocks do not. */
function opaque(store: Store, x: number, y: number, z: number): boolean {
  const v = store.get<CellVal>(`b:${x},${y},${z}`);
  const d = v && BLOCKS[v.i];
  return !!d && d.opacity === undefined;
}

/** Is there a wall you cannot see through between two neighbouring cells of one level? */
function walled(store: Store, y: number, ax: number, az: number, bx: number, bz: number): boolean {
  const v = store.get<EdgeVal>(edgeBetween(y, ax, az, bx, bz));
  return !!v && !!EDGES[v.i] && !EDGES[v.i].see;
}

const eye = (v: MiniVal): [number, number, number] => [v.x + 0.5, v.y + (v.e ?? 0) + 0.75 * (v.s || 1), v.z + 0.5];
const SIGHT = 60;

function clear(store: Store, a: [number, number, number], b: [number, number, number]): boolean {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) <= SIGHT && openTo(store, a, b) === 1;
}

/**
 * How far the straight line from `a` to `b` runs before something solid stands in it (a block,
 * or a wall that is not a window or a doorway), as a share of the way: 1 when it is open.
 */
export function openTo(store: Store, a: [number, number, number], b: [number, number, number]): number {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  const steps = Math.ceil(len / 0.2);
  let px = Math.floor(a[0]), pz = Math.floor(a[2]);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = Math.floor(a[0] + d[0] * t), y = Math.floor(a[1] + d[1] * t), z = Math.floor(a[2] + d[2] * t);
    if (i < steps && opaque(store, x, y, z)) return (i - 1) / steps;
    if (x !== px || z !== pz) {
      // Stepping into another cell: a wall on the edge crossed stops the eye. Across a corner,
      // either way round it must be open.
      if (x !== px && z !== pz) {
        if ((walled(store, y, px, pz, x, pz) || walled(store, y, x, pz, x, z)) && (walled(store, y, px, pz, px, z) || walled(store, y, px, z, x, z))) return (i - 1) / steps;
      } else if (walled(store, y, px, pz, x, z)) return (i - 1) / steps;
      px = x;
      pz = z;
    }
  }
  return 1;
}

/** Line of sight between two minis: from the looker's eyes to the other's head or feet. */
export function sees(store: Store, from: MiniVal, to: MiniVal): boolean {
  const e = eye(from), head = eye(to);
  return clear(store, e, head) || clear(store, e, [head[0], to.y + (to.e ?? 0) + 0.2, head[2]]);
}

export type Shown = 'yes' | 'ghost' | 'no';

/**
 * How a mini appears to player `me`. The GM (and everyone in free play) sees
 * all, with hidden minis ghosted. Players never see hidden minis or ones under
 * fog, and with line of sight on they see others only through the eyes of the
 * minis they control. The table screen (`PARTY`) sees through every player's.
 */
export function miniShown(store: Store, me: string, v: MiniVal, eyes: MiniVal[] | null): Shown {
  if (fullPowers(store, me)) return v.h ? 'ghost' : 'yes';
  if (v.h) return 'no';
  if (owns(store, me, v)) return 'yes';
  if (fogged(store, v.x, v.z)) return 'no';
  if (!eyes || !eyes.length) return 'yes'; // line of sight off, or a spectator with no mini
  return eyes.some((e) => sees(store, e, v)) ? 'yes' : 'no';
}

/** The minis a player sees through, or null when line of sight is switched off. */
export function eyesOf(store: Store, me: string): MiniVal[] | null {
  if (!setting(store, 'los', false)) return null;
  const out: MiniVal[] = [];
  for (const k of store.keys('m:')) {
    const v = store.get<MiniVal>(k)!;
    if (!v.h && owns(store, me, v)) out.push(v);
  }
  return out;
}

/**
 * What the players see of a mini between them, for the GM's "See as players": what any one of
 * them could see. Hidden and fogged minis are gone; with line of sight on, the rest show only
 * to the eyes of the minis that players control (`playerEyes`).
 */
export function shownToPlayers(store: Store, v: MiniVal, eyes: MiniVal[] | null): Shown {
  if (v.h) return 'no';
  if (v.o) return 'yes';
  if (fogged(store, v.x, v.z)) return 'no';
  if (!eyes || !eyes.length) return 'yes';
  return eyes.some((e) => sees(store, e, v)) ? 'yes' : 'no';
}

/** The minis the players see through, all of them together, or null when line of sight is switched off. */
export function playerEyes(store: Store): MiniVal[] | null {
  if (!setting(store, 'los', false)) return null;
  const out: MiniVal[] = [];
  for (const k of store.keys('m:')) {
    const v = store.get<MiniVal>(k)!;
    if (!v.h && v.o) out.push(v);
  }
  return out;
}

/** The most cells a tap of the fog tool takes for one room: a hall of 20 by 20. */
export const REGION_MAX = 400;

/**
 * The room or region a cell belongs to, for fog by the room: the floor connected to cell
 * (x, y, z) on its own level, as columns. `y` is the level one stands on (the cell above the
 * floor, the level its walls are stored at). A step to a neighbouring cell is stopped by
 * anything standing on the edge between them, by a block in that cell, and by there being no
 * floor under it (level 0 is the table itself, floor everywhere). Walls of every kind stop it,
 * a doorway and a window too: a room ends at its door, or one tap would take the corridor and
 * everything beyond with it. Furniture and other props do not.
 *
 * Null when there is no such region: the cell itself is solid or has no floor, or the area is
 * open ground, more than `cap` cells of it. The caller then does what it did before there were
 * rooms (one column), instead of flooding the whole table.
 */
export function regions(store: Store, x: number, y: number, z: number, cap = REGION_MAX): [x: number, z: number][] | null {
  const solid = (cx: number, cy: number, cz: number) => { const v = store.get<CellVal>(`b:${cx},${cy},${cz}`); return !!v && !!BLOCKS[v.i]; };
  const open = (cx: number, cz: number) => !solid(cx, y, cz) && (y === 0 || solid(cx, y - 1, cz));
  if (![x, y, z].every(Number.isInteger) || y < 0 || !open(x, z)) return null;
  const out: [number, number][] = [[x, z]], seen = new Set([`${x},${z}`]);
  for (let i = 0; i < out.length; i++) {
    const [cx, cz] = out[i];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz, k = `${nx},${nz}`;
      if (seen.has(k) || store.get(edgeBetween(y, cx, cz, nx, nz)) || !open(nx, nz)) continue;
      if (out.length >= cap) return null;
      seen.add(k);
      out.push([nx, nz]);
    }
  }
  return out;
}

const tieOf = (v: MiniVal): number => (typeof v.io === 'number' && Number.isFinite(v.io) ? v.io : 0);
const byTurn = (a: { id: string; v: MiniVal }, b: { id: string; v: MiniVal }): number =>
  b.v.ini! - a.v.ini! || tieOf(a.v) - tieOf(b.v) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Everyone with an initiative score, highest first. Equal scores go by `io` (set when rearranged by hand), then by id. */
export function turnOrder(store: Store): { id: string; v: MiniVal }[] {
  const out: { id: string; v: MiniVal }[] = [];
  for (const k of store.keys('m:')) {
    const v = store.get<MiniVal>(k)!;
    if (typeof v.ini === 'number') out.push({ id: k.slice(2), v });
  }
  return out.sort(byTurn);
}

/**
 * Move one mini to place `to` of the turn order (0 = first), as edits. Initiative stays what
 * the table reads, so the mover's score changes only as far as it must: it is pulled to the
 * score of the neighbour it passed. Among equal scores the order is then spelled out in `io`,
 * and only for those minis whose place it changes. Nothing to do: no edits.
 */
export function moveInOrder(store: Store, id: string, to: number): [string, MiniVal][] {
  const order = turnOrder(store), from = order.findIndex((o) => o.id === id);
  if (from < 0 || !Number.isFinite(to)) return [];
  to = Math.max(0, Math.min(order.length - 1, Math.round(to)));
  if (to === from) return [];
  const seq = order.filter((o) => o.id !== id), above = seq[to - 1], below = seq[to];
  const ini = Math.max(below?.v.ini ?? -Infinity, Math.min(above?.v.ini ?? Infinity, order[from].v.ini!));
  const { io: _, ...bare } = order[from].v;
  const moved = { id, v: { ...bare, ini } as MiniVal };
  seq.splice(to, 0, moved);
  // Those sharing the score, in the order wanted. If id order already gives it, no `io` is needed.
  const group = seq.filter((o) => o.v.ini === ini);
  const edits: [string, MiniVal][] = [];
  if ([...group].sort(byTurn).every((o, i) => o === group[i])) return [[`m:${id}`, moved.v]];
  group.forEach((o, i) => {
    const { io: _, ...rest } = o.v, v = (i ? { ...rest, io: i } : rest) as MiniVal;
    if (o === moved || tieOf(o.v) !== i) edits.push([`m:${o.id}`, v]);
  });
  return edits;
}

export function nextTurn(store: Store): Turn | null {
  const order = turnOrder(store);
  if (!order.length) return null;
  const cur = store.get<Turn>('turn');
  const i = cur ? order.findIndex((o) => o.id === cur.id) : -1;
  if (i < 0) return { id: order[0].id, round: cur?.round ?? 1 };
  const last = i === order.length - 1;
  return { id: order[last ? 0 : i + 1].id, round: (cur!.round || 1) + (last ? 1 : 0) };
}

/** Straight-line distance between two points in cells, and in feet at 5 ft per cell. */
export function measure(a: number[], b: number[]): { cells: number; feet: number } {
  const cells = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return { cells, feet: Math.round(cells) * 5 };
}

// ---- shaping the land ------------------------------------------------------------
// The brushes that sculpt and dress terrain, as pure edits of the store. Each takes a
// `put` to write through, so the board can make a whole stroke one undo step.

const MAX_Y = 40;
type Put = (key: string, value: unknown) => void;
const bk = (x: number, y: number, z: number) => `b:${x},${y},${z}`;

/** The highest block in a column. */
export function columnTop(store: Store, x: number, z: number): { y: number; id: string } | null {
  for (let y = MAX_Y - 1; y >= 0; y--) {
    const v = store.get<CellVal>(bk(x, y, z));
    if (v && BLOCKS[v.i]) return { y, id: v.i };
  }
  return null;
}

/** Carry whatever stands on a column (minis, walls along its sides) up or down with its surface. */
function carry(store: Store, x: number, z: number, from: number, by: number, put: Put): void {
  // A wall rides along unless the ground on its other side is staying at its level: then it
  // still has something to stand on there. Upper storeys move with the wall under them.
  const sides: [key: (y: number) => string, nx: number, nz: number][] = [
    [(y) => ek(x, y, z, 'n'), x, z - 1], [(y) => ek(x, y, z + 1, 'n'), x, z + 1],
    [(y) => ek(x, y, z, 'w'), x - 1, z], [(y) => ek(x + 1, y, z, 'w'), x + 1, z],
  ];
  for (const [key, nx, nz] of sides) {
    if (!store.get(key(from))) continue;
    const beside = columnTop(store, nx, nz);
    if ((beside ? beside.y + 1 : 0) === from) continue;
    let top = from;
    while (top + 1 < MAX_Y && store.get(key(top + 1))) top++;
    const levels = Array.from({ length: top - from + 1 }, (_, i) => from + i);
    for (const y of by > 0 ? levels.reverse() : levels) {
      if (y + by < 0 || y + by >= MAX_Y) continue;
      put(key(y + by), store.get(key(y)));
      put(key(y), null);
    }
  }
  for (const k of [...store.keys('m:')]) {
    const m = store.get<MiniVal>(k)!;
    if (m.x === x && m.z === z && m.y === from) put(k, { ...m, y: from + by });
  }
}

/**
 * What a game system should know of where a figure stands: the tags of the ground under its feet or the liquid
 * it stands in (lands.ts), and "deep" where that liquid is two levels deep or more. Nothing while it flies.
 */
export function standsOn(store: Store, m: Pick<MiniVal, 'x' | 'y' | 'z'> & { e?: number }): string[] {
  if (m.e || m.y < 1) return [];
  const id = store.get<CellVal>(bk(m.x, m.y - 1, m.z))?.i;
  if (!id) return [];
  const tags = [...tagsOf(id)];
  if (LIQUID[id] && m.y >= 2 && store.get<CellVal>(bk(m.x, m.y - 2, m.z))?.i === id && !tags.includes('deep')) tags.push('deep');
  return tags;
}

/** Under a liquid at the top of a column: the level of the lowest block of it, and what that lies on (null: the bare table). */
export function poolBed(store: Store, x: number, z: number): { top: number; low: number; id: string; bed: string | null } | null {
  const top = columnTop(store, x, z);
  if (!top || !LIQUID[top.id]) return null;
  let low = top.y;
  while (low > 0 && store.get<CellVal>(bk(x, low - 1, z))?.i === top.id) low--;
  return { top: top.y, low, id: top.id, bed: (low > 0 && store.get<CellVal>(bk(x, low - 1, z))?.i) || null };
}

/**
 * Raise (`by` 1) or lower (-1) the ground of one column by a level. Only natural ground
 * moves: floors and paving stay as they were built. What stands on it rides along.
 * Under a liquid it is the bed that moves and the surface that stays: lowering makes it
 * deeper, raising shallower, but never dry (painting other ground over it does that).
 */
export function sculpt(store: Store, x: number, z: number, by: 1 | -1, put: Put): boolean {
  const top = columnTop(store, x, z);
  if (!top) {
    if (by > 0) put(bk(x, 0, z), { i: 'grass' });
    return by > 0;
  }
  const pool = poolBed(store, x, z);
  if (pool) {
    if (by > 0) {
      if (pool.low === pool.top) return false;
      put(bk(x, pool.low, z), { i: pool.bed && GROUND[pool.bed] ? pool.bed : LIQUID[pool.id].bed });
      return true;
    }
    // (The table always keeps its last layer of ground, under water too.)
    if (!pool.bed || !GROUND[pool.bed] || pool.low <= 1) return false;
    put(bk(x, pool.low - 1, z), { i: pool.id });
    return true;
  }
  if (!GROUND[top.id]) return false;
  const on = store.get<CellVal>(bk(x, top.y + 1, z));
  if (by > 0) {
    if (top.y + 2 >= MAX_Y) return false;
    if (on) put(bk(x, top.y + 2, z), on);
    put(bk(x, top.y + 1, z), { i: top.id });
  } else {
    if (top.y === 0) return false; // the table always keeps its last layer of ground
    put(bk(x, top.y, z), on ?? null);
    if (on) put(bk(x, top.y + 1, z), null);
  }
  carry(store, x, z, top.y + 1, by, put);
  return true;
}

/** Bring a column's ground to the given height, a level at a time. */
export function levelTo(store: Store, x: number, z: number, y: number, put: Put): void {
  for (let i = 0; i < MAX_Y; i++) {
    const top = columnTop(store, x, z);
    if (top && LIQUID[top.id]) return; // a pool has a level of its own
    const at = top ? top.y : -1;
    if (at === y || !sculpt(store, x, z, at < y ? 1 : -1, put)) return;
  }
}

/** Change what the surface of a column is made of: grass to sand, a path of stone, a river of water. */
export function resurface(store: Store, x: number, z: number, id: string, put: Put): void {
  const top = columnTop(store, x, z);
  if (!top) put(bk(x, 0, z), { i: id });
  else if (top.id !== id && !store.get(bk(x, top.y + 1, z))) put(bk(x, top.y, z), { i: id });
}

function chance(x: number, z: number, salt: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

/** What grows or lies on each kind of ground, and how often (the rest of the cells stay open). */
const DRESSING: Record<string, [prop: string, share: number][]> = {
  grass: [['tree', 0.09], ['bush', 0.05], ['flowers', 0.05], ['rock', 0.02]],
  meadow: [['flowers', 0.12], ['bush', 0.06], ['tree', 0.04], ['reeds', 0.04]],
  moss: [['pine', 0.15], ['mushroom', 0.06], ['log', 0.03], ['stump', 0.03], ['rock', 0.03]],
  dirt: [['stump', 0.04], ['log', 0.04], ['rock', 0.04], ['deadtree', 0.03]],
  mud: [['reeds', 0.14], ['log', 0.03], ['deadtree', 0.03]],
  sand: [['cactus', 0.07], ['palm', 0.05], ['rock', 0.04]],
  gravel: [['rock', 0.1], ['deadtree', 0.02]],
  clay: [['cactus', 0.05], ['rock', 0.06], ['deadtree', 0.03]],
  basalt: [['rock', 0.08], ['stalagmite', 0.05], ['crystal', 0.02]],
  snow: [['pine', 0.14], ['rock', 0.04], ['deadtree', 0.03]],
};

/**
 * What the grow brush would put on a cell of this ground, if anything. It follows from the
 * spot alone, so everyone grows the same wood and brushing twice changes nothing. Woods
 * gather by kind, and reeds crowd the water's edge.
 */
export function dressing(ground: string, x: number, z: number, wet: boolean, salt = 0): string | null {
  const r = chance(x, z, 1 + salt);
  if (wet && (ground === 'grass' || ground === 'meadow' || ground === 'mud' || ground === 'dirt')) return r < 0.4 ? 'reeds' : null;
  let acc = 0;
  for (const [prop, share] of DRESSING[ground] ?? []) {
    acc += share;
    if (r >= acc) continue;
    if (prop !== 'tree') return prop;
    const wood = chance(Math.floor(x / 5), Math.floor(z / 5), 2); // one kind of tree to a stretch of wood
    return wood < 0.3 ? 'pine' : wood < 0.5 ? 'birch' : wood < 0.62 ? 'poplar' : 'tree';
  }
  return null;
}

/** Dress one column with what suits its ground. Leaves alone anything already standing there. */
export function grow(store: Store, x: number, z: number, put: Put): void {
  const top = columnTop(store, x, z);
  if (!top || !GROUND[top.id] || top.y + 1 >= MAX_Y || store.get(bk(x, top.y + 1, z))) return;
  for (const k of store.keys('m:')) {
    const m = store.get<MiniVal>(k)!;
    if (m.x === x && m.z === z) return;
  }
  const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => columnTop(store, x + dx, z + dz)?.id === 'water');
  const prop = dressing(top.id, x, z, wet);
  if (prop) put(bk(x, top.y + 1, z), { i: prop });
}
