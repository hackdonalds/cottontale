// The world around the table: what lies beyond the edge of the play area, out to the horizon,
// and the sky over it. Pure data and geometry (no three.js): `worldview.ts` draws it.
//
// A world is one of a few kinds of land (hills, mountains, sea, dunes, a cave, or the plain
// wooden table of old). It is a board's atmosphere (`at:world`, see theme.ts), and a theme's
// mood may name the one that suits it. Beyond the table it is one ring of land, seeded, whose
// inner edge lies level with the table so the two meet without a seam; it climbs as it goes
// out, and its far edge is lost in the haze where the sky takes over.

export const WORLD_IDS = ['hills', 'mountains', 'sea', 'dunes', 'cave', 'table'] as const;
export type WorldId = typeof WORLD_IDS[number];
export const DEFAULT_WORLD: WorldId = 'hills';
export const isWorld = (v: unknown): v is WorldId => WORLD_IDS.includes(v as WorldId);
/** The world a board shows: what is stored if it is one, else what its theme names, else the default. */
export const worldOf = (stored: unknown, theme?: unknown): WorldId => (isWorld(stored) ? stored : isWorld(theme) ? theme : DEFAULT_WORLD);

export type Season = 'summer' | 'spring' | 'autumn' | 'winter';

/** How the world reads to a person: the menu and the theme editor show these. */
export const WORLD_LABELS: Record<WorldId, string> = { hills: 'Hills', mountains: 'Mountains', sea: 'Coast', dunes: 'Dunes', cave: 'Cavern', table: 'Table' }; // (not 'Sea' or 'Cave': those are soundscapes, in the same drawer)

/** What a world is made of: the ground of the open field (by season), its rock, and for the sea, its water. */
interface Kind { field: Record<Season, string>; rock: string; snow?: number; water?: string; /** What grows on land well above the water (the sea's islands). */ green?: string }
const KINDS: Record<Exclude<WorldId, 'table'>, Kind> = {
  hills: { field: { summer: '#6c9245', spring: '#649044', autumn: '#8a8146', winter: '#d6dde6' }, rock: '#857f76' },
  mountains: { field: { summer: '#6f8f4a', spring: '#66904a', autumn: '#8a7f4c', winter: '#d6dde6' }, rock: '#7c7870', snow: 30 },
  sea: { field: { summer: '#d8c48e', spring: '#d4c28e', autumn: '#ccb988', winter: '#c8c0ae' }, rock: '#9a8c74', water: '#2b6f8c', green: '#5f7f45' },
  dunes: { field: { summer: '#e2c88c', spring: '#e0c88f', autumn: '#d8b97e', winter: '#dccdab' }, rock: '#c9a56c' },
  cave: { field: { summer: '#5e5a55', spring: '#5e5a55', autumn: '#5e5a55', winter: '#5e5a55' }, rock: '#46423e' },
};

/** What the open field beyond the built land looks like: its colour, or null for the wooden table. */
export function fieldColour(w: WorldId, season: Season): string | null {
  return w === 'table' ? null : KINDS[w].field[season] ?? KINDS[w].field.summer;
}
/** The sea's water colour, if the world has any. */
export const waterColour = (w: WorldId): string | null => (w === 'table' ? null : KINDS[w].water ?? null);

/** The sky over a world: overhead and at the horizon. A cave has a roof of dark whatever the sky; the table a dark room. */
export interface SkyColours { top: string; horizon: string }
export function worldSky(w: WorldId, sky: SkyColours, bg: string): SkyColours {
  if (w === 'table') return { top: bg, horizon: bg };
  if (w === 'cave') return { top: '#030303', horizon: mixHex(bg, '#141210', 0.5) };
  return sky;
}

// ---- the ring of land ----------------------------------------------------------------

/** The ring's size: from the edge of the table (a square, half-width `inner`) out to `outer`, in cells. */
export const RING = { inner: 96, outer: 380, around: 160, out: 30 };

export interface Ring {
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Linear-ish 0..1 r, g, b per vertex (sRGB values; the view converts). */
  colors: Float32Array;
  index: Uint32Array;
}

/** A small, seeded, smooth noise in two dimensions (value noise on a lattice), -1..1. */
export function noise2(seed: number, x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const h = (a: number, b: number) => {
    let n = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 982451653)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const s = (t: number) => t * t * (3 - 2 * t), u = s(xf), v = s(yf);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
/** Several octaves of it. */
function fbm(seed: number, x: number, y: number, octaves = 4): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) { sum += amp * noise2(seed + o * 101, x * f, y * f); norm += amp; amp *= 0.5; f *= 2.03; }
  return sum / norm;
}
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * How high the land is at (x, z), `d` cells out from the table's edge. Zero at the edge,
 * so the ring meets the table level; below zero is under the sea.
 */
export function heightAt(w: WorldId, seed: number, x: number, z: number, d: number): number {
  const n = (s: number, o = 4) => fbm(seed + s, x / 46, z / 46, o);
  switch (w) {
    case 'hills': return smooth(0, 70, d) * (7 + 9 * n(0)) + smooth(60, 220, d) * (12 + 14 * n(7, 3));
    case 'mountains': {
      const ridge = 1 - Math.abs(fbm(seed + 13, x / 70, z / 70, 4));
      return smooth(0, 60, d) * (5 + 6 * n(0)) + smooth(70, 200, d) * (18 + 52 * ridge * ridge);
    }
    case 'dunes': return smooth(0, 50, d) * (3 + 4 * (Math.sin((x * 0.7 + z) / 9 + 3 * n(2, 2)) * 0.5 + 0.5) + 3 * n(4, 3)) + smooth(80, 240, d) * 8 * (n(9, 2) + 0.6);
    case 'sea': {
      const isles = Math.max(0, fbm(seed + 21, x / 60, z / 60, 3) - 0.25) * 60;
      return -smooth(0, 14, d) * 4 + smooth(60, 160, d) * isles;
    }
    case 'cave': return smooth(6, 60, d) * (80 + 30 * n(0, 3)) + smooth(0, 6, d) * 1.5 * n(3, 2);
    default: return 0;
  }
}

const rgb = (hex: string): [number, number, number] => {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};
function mixHex(a: string, b: string, t: number): string {
  const x = rgb(a), y = rgb(b);
  return '#' + x.map((c, i) => Math.round((c + (y[i] - c) * t) * 255).toString(16).padStart(2, '0')).join('');
}

/** Where the inner square's edge is, going out from the middle at angle `a`. */
const edgeAt = (a: number, half: number): number => half / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));

/**
 * The land beyond the table, as one mesh: `around` columns of vertices round the table, `out`
 * rows from its square edge to the circle at `outer` (rows close together near the table, where
 * they are seen up close). Null for the table, which has no land around it.
 */
export function buildRing(w: WorldId, season: Season, seed = 1, size = RING): Ring | null {
  if (w === 'table') return null;
  const k = KINDS[w], field = rgb(fieldColour(w, season)!), rock = rgb(k.rock), snow = rgb('#e6ecf2'), green = k.green ? rgb(k.green) : null;
  const { around, out, inner, outer } = size, cols = around, rows = out + 1;
  const positions = new Float32Array(cols * rows * 3), colors = new Float32Array(cols * rows * 3);
  const hs = new Float32Array(cols * rows);
  for (let j = 0; j < cols; j++) {
    const a = (j / cols) * Math.PI * 2, s = edgeAt(a, inner), cx = Math.cos(a), cz = Math.sin(a);
    for (let i = 0; i < rows; i++) {
      const t = Math.pow(i / out, 1.7), r = s + (outer - s) * t, d = r - s, x = cx * r, z = cz * r;
      const y = i === 0 ? 0 : heightAt(w, seed, x, z, d), v = j * rows + i;
      positions.set([x, y, z], v * 3);
      hs[v] = y;
    }
  }
  // Colour by height and steepness: the field's ground on the flat, rock where it climbs, snow on high peaks (and everywhere in winter's mountains).
  for (let j = 0; j < cols; j++) {
    for (let i = 0; i < rows; i++) {
      const v = j * rows + i, nb = j * rows + Math.min(rows - 1, i + 1), pb = j * rows + Math.max(0, i - 1);
      const run = Math.hypot(positions[nb * 3] - positions[pb * 3], positions[nb * 3 + 2] - positions[pb * 3 + 2]) || 1;
      const slope = Math.abs(hs[nb] - hs[pb]) / run, y = hs[v];
      let c: [number, number, number] = [...field];
      if (green) { const g = smooth(1.5, 5, y); c = c.map((x, n) => x + (green[n] - x) * g) as typeof c; }
      const steep = w === 'cave' ? smooth(0.2, 0.6, slope) : smooth(0.35, 0.9, slope);
      c = c.map((x, n) => x + (rock[n] - x) * steep) as typeof c;
      if (k.snow !== undefined) { const sn = smooth(k.snow + (season === 'winter' ? -20 : 0), k.snow + 14, y) * (1 - smooth(0.9, 1.4, slope) * 0.5); c = c.map((x, n) => x + (snow[n] - x) * sn) as typeof c; }
      if (w === 'sea' && y < -0.2) c = c.map((x) => x * 0.75) as typeof c; // wet sand under the water
      // A little variety, so the land is not one flat colour (none at the table's edge, which must match).
      const vary = i === 0 ? 0 : noise2(seed + 55, positions[v * 3] / 9, positions[v * 3 + 2] / 9) * 0.06;
      colors.set(c.map((x) => Math.min(1, Math.max(0, x * (1 + vary)))), v * 3);
    }
  }
  const index = new Uint32Array(cols * out * 6);
  let p = 0;
  for (let j = 0; j < cols; j++) {
    const jn = (j + 1) % cols;
    for (let i = 0; i < out; i++) {
      const a = j * rows + i, b = jn * rows + i, c = j * rows + i + 1, d = jn * rows + i + 1;
      index.set([a, b, c, b, d, c], p); // wound so the land faces up
      p += 6;
    }
  }
  return { positions, colors, index };
}
