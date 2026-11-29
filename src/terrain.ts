// Natural ground as one continuous surface.
//
// The table is still a grid of stacked cells (that is what the rules, the minis and
// the network see), but ground is not drawn as cubes. Every cell keeps a flat pad
// at its own height, so a mini stands level, and around it the land eases over to
// its neighbours: a step of one level is a rounded bank, grass shades into sand or
// bare earth, and a drop of two levels or more is a cliff of broken rock. Pure
// geometry from the columns it is given.
import * as THREE from 'three';
import { LIQUID } from './liquid';

/**
 * Blocks that are ground. `kind` is what the surface is made of (2 earth/stone, 3 growth). The rest is how it
 * looks close to (groundlook.ts): `grain` is the surface it draws (0 earth, 1 growth, 2 sand, 3 pebbles,
 * 4 cracked, 5 rock, 6 snow, 7 ice, 8 mud), `rough` how dull it is (1) or glossy (0), `rise` how it stands
 * against a neighbour where they meet (the higher creeps over the lower), and `grit` how coarse, if not as `kind` says.
 */
export interface Ground { color: string; kind: number; grain: number; rough: number; rise: number; grit?: number }
export const GROUND: Record<string, Ground> = {
  grass: { color: '#7da04c', kind: 3, grain: 1, rough: 0.95, rise: 0.15 }, meadow: { color: '#5c8a44', kind: 3, grain: 1, rough: 0.95, rise: 0.2 },
  moss: { color: '#74875c', kind: 3, grain: 1, rough: 0.95, rise: 0.1 },
  dirt: { color: '#8b5e3c', kind: 2, grain: 0, rough: 0.95, rise: 0 }, mud: { color: '#5b4636', kind: 2, grain: 8, rough: 0.7, rise: -0.15 },
  sand: { color: '#e2cf96', kind: 2, grain: 2, rough: 1, rise: -0.05, grit: 1.7 }, gravel: { color: '#9a958c', kind: 2, grain: 3, rough: 0.9, rise: 0.1 },
  clay: { color: '#b5651d', kind: 2, grain: 4, rough: 0.85, rise: 0, grit: 1.8 }, basalt: { color: '#3a3d45', kind: 2, grain: 5, rough: 0.6, rise: 0.2 },
  snow: { color: '#dde4ec', kind: 2, grain: 6, rough: 0.8, rise: 0.25, grit: 1.55 },
  ice: { color: '#8fbfd6', kind: 2, grain: 7, rough: 0.15, rise: -0.2, grit: 1.55 },
};
/** The grounds in the order the map numbers them. */
export const GROUND_IDS = Object.keys(GROUND);
/**
 * Which ground each cell is, for the shader: a texel a cell, row by row from (x0, z0). Red is the ground's
 * number (255: not ground), green the height of its surface in levels.
 */
export interface GroundMap { x0: number; z0: number; w: number; h: number; data: Uint8Array }

/**
 * The topmost visible block of a column: `y` is the block's own level, so its surface is at `y + 1`.
 * Under a liquid, `under` is what it lies on: the level and kind of the first block below it that is
 * not that liquid (level -1 and no kind: the bare table).
 */
export interface Column { y: number; id: string; under?: { y: number; id: string | null } }

export interface Terrain {
  geometry: THREE.BufferGeometry;
  /** For each triangle: the cell it belongs to, and whether it is a bank side rather than walkable top. */
  cells: [x: number, y: number, z: number][];
  side: boolean[];
  /** Cells ("x,z") whose rim is not level: small things should keep to the pad in the middle. */
  sloped: Set<string>;
  /** For cells in a hollow: how far the highest point of the rim stands above the cell's own level. */
  hollow: Map<string, number>;
  map: GroundMap;
  /** How high the ground stands at a point of cell (x, z), `iu` and `iv` twentieths in from its low corner. Null where the cell is not ground. */
  height: (x: number, z: number, iu: number, iv: number) => number | null;
}

/**
 * Where a sloped cell has points, in twentieths across it: in the bank on either side, none in
 * the level pad between (6 to 14: the pad is 0.4 wide). Few enough that a table of nothing but
 * hills is still a phone-sized mesh, and is rebuilt in a blink when the land changes.
 */
const AT = [0, 3, 6, 14, 17, 20], N = AT.length - 1, FINE = 20;
const PAD = 0.2; // from the middle of a cell to the edge of its level pad
/** How far a level change must be before it stops being a bank and stands as a cliff. */
const CLIFF = 2;
/** At a cliff the top rounds off and the foot gathers scree: each as if the other side were only this far away. */
const LIP = 0.3;
const EARTH = new THREE.Color('#8b6a48'), ROCK = new THREE.Color('#857a6c'), CUT = new THREE.Color('#6f4f36');
/** What shows where ground is cut through: earth under soil, stone under rock. */
const CUT_ROCK = new THREE.Color('#4a4a52'), WET = new THREE.Color('#6b5a44'), CHAR = new THREE.Color('#2a2321');
const STONY = new Set(['basalt', 'gravel']);
/** A roll of the dice in [0, 1) that follows from the numbers alone: the same rock for everyone. */
function dice(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}
/** From the middle of one cell (0) to the middle of the next (1): level across the pads, an easy S between. */
function ease(f: number): number {
  const t = Math.min(1, Math.max(0, (f - PAD) / (1 - 2 * PAD)));
  return t + (t * t * (3 - 2 * t) - t) * 0.6;
}

/**
 * What the ground needs to know of a column. Under a liquid the ground carries on as its bed: `id` is then
 * the ground it lies on, `h` the top of that, and `wet` the liquid over it.
 */
interface Cell { h: number; y: number; id: string; ground: boolean; wet: string; color: THREE.Color | null; kind: number }
/** The land at one point, as one of the cells around it sees it. */
/** (`o`: the colour the lie of the land lays over the ground here, and how much of it shows.) */
interface Spot { h: number; r: number; g: number; b: number; k: number; o: [r: number, g: number, b: number, a: number] }

/**
 * @param columns every column's topmost visible block, keyed "x,z"
 * @param worn how trodden a ground cell is, 0..1 (near walls, floors and paths): it shades to bare earth
 */
export function buildTerrain(columns: Map<string, Column>, worn: (x: number, z: number) => number): Terrain {
  const pos: number[] = [], col: number[] = [], over: number[] = [], kind: number[] = [], index: number[] = [];
  const cells: Terrain['cells'] = [], side: boolean[] = [], sloped = new Set<string>(), hollow = new Map<string, number>();
  const tmp = new THREE.Color();

  // The columns again, by number: this is asked for many times a cell.
  const nk = (x: number, z: number) => (x + 2048) * 4096 + (z + 2048);
  const grid = new Map<number, Cell>(), wear = new Map<number, number>();
  for (const [key, c] of columns) {
    const [x, z] = key.split(',').map(Number), pool = LIQUID[c.id] && c.under;
    // A liquid lies on the ground under it, or (poured straight onto the table) on a bed of its own making. On a floor it has no bed of ground.
    const id = pool ? (pool.id === null ? LIQUID[c.id].bed : pool.id) : c.id, g = GROUND[id], y = pool ? pool.y : c.y;
    grid.set(nk(x, z), { h: y + 1, y, id, ground: !!g, wet: pool && g ? c.id : '', color: g ? new THREE.Color(g.color) : null, kind: g?.kind ?? 2 });
  }
  const wornAt = (x: number, z: number): number => {
    const k = nk(x, z);
    let w = wear.get(k);
    if (w === undefined) wear.set(k, w = worn(x, z));
    return w;
  };

  /**
   * The land at a point of cell (x, z), `iu` and `iv` twentieths in from its low corner. Every
   * point lies between the middles of four cells (two, along an edge) and takes after each by
   * how near it is. Built blocks and bare table neither lift nor lower the ground beside them.
   * Across a cliff the two sides do not meet: each only leans a little toward the other.
   */
  const out: Spot = { h: 0, r: 0, g: 0, b: 0, k: 0, o: [0, 0, 0, 0] };
  const spot = (me: Cell, x: number, z: number, iu: number, iv: number): Spot => {
    const u = iu / FINE, v = iv / FINE;
    const x0 = u < 0.5 ? x - 1 : x, z0 = v < 0.5 ? z - 1 : z;
    const tx = ease(u < 0.5 ? u + 0.5 : u - 0.5), tz = ease(v < 0.5 ? v + 0.5 : v - 0.5);
    let sum = 0, h = 0, r = 0, g = 0, b = 0, k = 0, w = 0, lo = Infinity, hi = -Infinity, wet = 0, hot = 0, most = 0;
    for (let i = 0; i < 4; i++) {
      const wt = (i & 1 ? tx : 1 - tx) * (i & 2 ? tz : 1 - tz);
      if (wt <= 0) continue;
      const cx = x0 + (i & 1), cz = z0 + (i >> 1), c = cx === x && cz === z ? me : grid.get(nk(cx, cz));
      if (!c || !c.ground) continue;
      sum += wt;
      if (c.wet) { if (LIQUID[c.wet].glow) hot += wt; else wet += wt; }
      const d = c.h - me.h;
      h += wt * (Math.abs(d) >= CLIFF ? me.h + Math.sign(d) * LIP : c.h);
      lo = Math.min(lo, c.y);
      hi = Math.max(hi, c.y);
      most = Math.max(most, wt);
      r += wt * c.color!.r; g += wt * c.color!.g; b += wt * c.color!.b;
      k += wt * c.kind;
      w += wt * wornAt(cx, cz);
    }
    out.h = h / sum;
    r /= sum; g /= sum; b /= sum; k /= sum; w /= sum;
    // How far out of the pad this is: 0 in it, 1 on the rim of the cell.
    const rim = Math.min(1, (1 - most / sum) * 2);
    // A drop of one level is a grassy bank with earth showing through; more than that is a rock face.
    const steep = Math.min(1, (hi - lo) / 2) * rim;
    const lay: [THREE.Color, number][] = [[steep > 0.5 ? ROCK : EARTH, steep > 0.5 ? steep * 0.85 : steep * 0.7], [EARTH, w * (0.45 + 0.15 * rim)]];
    if (wet) lay.push([WET, Math.min(0.8, (wet / sum) * 1.5)]); // damp earth at the water's edge, and under it
    if (hot) lay.push([CHAR, Math.min(0.9, (hot / sum) * 1.7)]); // and burnt black beside what burns
    const c = tmp.setRGB(r, g, b), o = out.o;
    o[0] = o[1] = o[2] = 0;
    let keep = 1;
    for (const [paint, much] of lay) {
      c.lerp(paint, much);
      o[0] += (paint.r - o[0]) * much; o[1] += (paint.g - o[1]) * much; o[2] += (paint.b - o[2]) * much;
      keep *= 1 - much;
    }
    // The same paint apart from the ground under it, for the shader to lay over whatever ground it finds there.
    o[3] = 1 - keep;
    if (o[3] > 1e-4) { o[0] /= o[3]; o[1] /= o[3]; o[2] /= o[3]; } else { o[0] = EARTH.r; o[1] = EARTH.g; o[2] = EARTH.b; }
    out.r = c.r; out.g = c.g; out.b = c.b;
    out.k = k + (2 - k) * Math.max(steep, w * (0.45 + 0.15 * rim));
    return out;
  };

  // Points are shared wherever two cells agree on the height of the land there: that is everywhere but along a cliff.
  const shared = new Map<number, number>();
  const point = (me: Cell, x: number, z: number, iu: number, iv: number): { i: number; h: number } => {
    const s = spot(me, x, z, iu, iv), key = ((x * FINE + iu + 41000) * 82000 + z * FINE + iv + 41000) * 16384 + Math.round(s.h * 500);
    let i = shared.get(key);
    if (i === undefined) {
      i = pos.length / 3;
      pos.push(x + iu / FINE, s.h, z + iv / FINE);
      col.push(s.r, s.g, s.b);
      over.push(s.o[0], s.o[1], s.o[2], s.o[3]);
      kind.push(s.k);
      shared.set(key, i);
    }
    return { i, h: s.h };
  };
  const own = (x: number, y: number, z: number, c: THREE.Color, k: number): number => {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    over.push(c.r, c.g, c.b, 1); // a face is all its own colour: no ground shows on it
    kind.push(k);
    return pos.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number, cell: Terrain['cells'][number], isSide: boolean) => {
    index.push(a, b, c);
    cells.push(cell);
    side.push(isSide);
  };

  /** Is everything around this cell ground at its own level (or nothing that moves ground)? Then it is simply flat. */
  const level = (me: Cell, x: number, z: number): boolean => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const c = (dx || dz) && grid.get(nk(x + dx, z + dz));
      if (c && (c.wet || (c.ground && c.h !== me.h))) return false;
    }
    return true;
  };

  for (const [key, top] of columns) {
    const [x, z] = key.split(',').map(Number), me = grid.get(nk(x, z))!, h = me.h, cell: Terrain['cells'][number] = [x, top.y, z];
    if (!me.ground) continue;
    if (level(me, x, z)) {
      const a = point(me, x, z, 0, 0).i, b = point(me, x, z, 0, FINE).i, c = point(me, x, z, FINE, FINE).i, d = point(me, x, z, FINE, 0).i;
      tri(a, b, c, cell, false);
      tri(a, c, d, cell, false);
    } else {
      sloped.add(key);
      const at: number[][] = [];
      let over = 0;
      for (let a = 0; a <= N; a++) {
        at.push([]);
        for (let b = 0; b <= N; b++) {
          const p = point(me, x, z, AT[a], AT[b]);
          at[a].push(p.i);
          over = Math.max(over, p.h - h);
        }
      }
      if (over > 0.01) hollow.set(key, over);
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const p = at[a][b], q = at[a][b + 1], r = at[a + 1][b + 1], s = at[a + 1][b];
        // Split each square across the diagonal that points away from the middle, so banks fold evenly all round.
        if ((a < N / 2) === (b < N / 2)) { tri(p, q, r, cell, false); tri(p, r, s, cell, false); }
        else { tri(p, q, s, cell, false); tri(q, r, s, cell, false); }
      }
    }
    // Where this cell stands above what is beside it without meeting it, close the gap. Against other
    // ground that is a cliff: broken rock in beds. Against something that is not ground (a floor,
    // water, the bare table) it is a cut face of earth, like the edge of a diorama.
    const stony = STONY.has(me.id);
    // Each edge, walked so that the lower side is on the left: [dx, dz, then the edge's two ends in twentieths].
    const edges: [number, number, number, number, number, number][] = [[-1, 0, 0, 0, 0, FINE], [0, 1, 0, FINE, FINE, FINE], [1, 0, FINE, FINE, FINE, 0], [0, -1, FINE, 0, 0, 0]];
    for (const [dx, dz, u0, v0, u1, v1] of edges) {
      const other = grid.get(nk(x + dx, z + dz)), cliff = !!other?.ground;
      const floor = other ? other.h : 0;
      const run: { x: number; z: number; a: number; b: number }[] = [];
      let drop = 0;
      for (let s = 0; s <= N; s++) {
        const iu = u0 + ((u1 - u0) * AT[s]) / FINE, iv = v0 + ((v1 - v0) * AT[s]) / FINE;
        const a = spot(me, x, z, iu, iv).h;
        // The same point as the cell beside sees it: across the edge, so at its far side.
        const b = cliff ? spot(other!, x + dx, z + dz, iu - dx * FINE, iv - dz * FINE).h : floor;
        run.push({ x: x + iu / FINE, z: z + iv / FINE, a, b });
        drop = Math.max(drop, a - b);
      }
      if (drop <= 0.01) continue;
      // A cliff is built in courses, each knocked a little out of line; its foot goes into the scree below.
      const rough = cliff && drop >= 0.6, rows = rough ? Math.min(10, Math.ceil(drop / 0.3)) : 1, sink = rough ? 0.12 : 0;
      const face = (p: (typeof run)[number], j: number): number => {
        const t = j / rows, y = p.a + (p.b - sink - p.a) * t;
        if (!cliff) return own(p.x, y, p.z, tmp.copy(stony ? CUT_ROCK : CUT).multiplyScalar(0.65 + 0.35 * Math.min(1, (y - floor) / 1.2)), 2);
        // Where it lies follows from the spot alone, so two faces that meet at a corner meet exactly.
        const fx = Math.round(p.x * FINE), fz = Math.round(p.z * FINE), fy = Math.round(y * 50);
        const jut = rough && j > 0 && j < rows ? 0.22 : 0;
        // Beds of rock: bands of a shade each, lying a little off level, darker toward the foot.
        const bed = dice(Math.floor(y * 2.6 + dice(fx >> 3, fz >> 3, 5) * 0.8), 3, 7);
        const c = tmp.copy(stony ? CUT_ROCK : ROCK).multiplyScalar((0.6 + 0.5 * bed) * (0.78 + 0.22 * (1 - t)));
        if (j === 0) c.lerp(EARTH, 0.35); // soil along the brow
        return own(p.x + (dice(fx, fy, fz) - 0.5) * jut, y, p.z + (dice(fz, fy, fx + 7) - 0.5) * jut, c, 2);
      };
      let before: number[] | null = null;
      for (let s = 0; s <= N; s++) {
        const p = run[s], open = p.a - p.b > 0.01 || (s > 0 && run[s - 1].a - run[s - 1].b > 0.01) || (s < N && run[s + 1].a - run[s + 1].b > 0.01);
        if (!open) { before = null; continue; }
        const now: number[] = [];
        for (let j = 0; j <= rows; j++) now.push(face(p, j));
        if (before && (p.a - p.b > 0.01 || run[s - 1].a - run[s - 1].b > 0.01)) {
          for (let j = 0; j < rows; j++) {
            tri(before[j], before[j + 1], now[j], cell, true);
            tri(now[j], before[j + 1], now[j + 1], cell, true);
          }
        }
        before = now;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setAttribute('over', new THREE.Float32BufferAttribute(over, 4));
  geometry.setAttribute('kind', new THREE.Float32BufferAttribute(kind, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const key of columns.keys()) {
    const [x, z] = key.split(',').map(Number);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  if (x0 > x1) x0 = x1 = z0 = z1 = 0;
  const mw = x1 - x0 + 1, mh = z1 - z0 + 1, data = new Uint8Array(mw * mh * 4).fill(255);
  for (const key of columns.keys()) {
    const [x, z] = key.split(',').map(Number), c = grid.get(nk(x, z))!, n = c.ground ? GROUND_IDS.indexOf(c.id) : -1;
    if (n < 0) continue;
    const i = ((z - z0) * mw + x - x0) * 4;
    data[i] = n;
    data[i + 1] = c.h;
  }
  const height: Terrain['height'] = (x, z, iu, iv) => {
    const c = grid.get(nk(x, z));
    return c?.ground ? spot(c, x, z, iu, iv).h : null;
  };
  return { geometry, cells, side, sloped, hollow, map: { x0, z0, w: mw, h: mh, data }, height };
}
