// What land and what liquids there are: data, not code.
//
// A ground or a liquid is a handful of numbers (a colour, which surface it draws, how it
// stands against its neighbours, what a game system should know about it) and nothing else:
// the ones the app comes with are a file (`lands.json`), and a theme may bring more
// (`GameTheme.lands`). Both are read by the same strict parsers, so what a stranger's theme
// can ask of the shaders is exactly what ours can. They live in `GROUND` and `LIQUID`, which
// fill and empty at run time: `id in GROUND` is how "is this ground?" is asked.
import BUILT_IN from './lands.json';

/**
 * A ground. `kind` is what its surface is made of (2 earth or stone, 3 growth: plants take to it).
 * `grain` is the surface it draws (0 earth, 1 growth, 2 sand, 3 stones, 4 cracked, 5 slabs, 6 snow,
 * 7 ice, 8 mud, 9 leaf litter, 10 furrows) and `size` how many of its stones, plates or furrows
 * go to a cell. `rough`: dull (1) to glossy (0). `rise`: how it stands against a neighbour where they
 * meet (the higher creeps over the lower). `grit`: how coarse, if not as `kind` says.
 */
export interface Ground { name: string; color: string; kind: number; grain: number; rough: number; rise: number; grit?: number; size?: number; tags?: string[] }
/** How a liquid is drawn: as water (see-through by `clear`, edged with `foam`) or as lava (a crust of `deep` over the glow of `shallow`). */
export interface LiquidLook { kind: 'water' | 'lava'; shallow: string; deep: string; clear: number; foam: number; speed: number; rough: number; shine?: number }
/**
 * A liquid. `low`: how far below the top of its block the surface lies. `bed`: the ground it lies on
 * where nobody built one. `glow`: the light it sheds, if any (colour, strength).
 */
export interface LiquidDef { name: string; color: string; low: number; bed: string; glow?: [color: string, power: number]; look: LiquidLook; tags?: string[] }
export interface Lands { grounds: Record<string, Ground>; liquids: Record<string, LiquidDef> }

export const GRAINS = 11;
/** The namespace a theme's lands are registered under: `land:<name>`. */
export const LAND_NS = 'land';
/** How many grounds the shader has room for, and how many a theme may bring of each. */
export const MAX_GROUNDS = 32, MAX_THEME_LANDS = 6;
const NAME = /^[a-z][a-z0-9_-]{0,23}$/, HEX = /^#[0-9a-f]{6}$/i, TAG = /^[a-z][a-z0-9_]{0,15}$/;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const name = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 24) : '');
const hex = (v: unknown): string | null => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null);
const tags = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((t): t is string => typeof t === 'string' && TAG.test(t)))].slice(0, 6);

/** Read a ground somebody else wrote: every number clamped to what the shader is made for, or null. */
export function parseGround(raw: unknown): Ground | null {
  const r = obj(raw), n = r && name(r.name), color = r && hex(r.color);
  if (!r || !n || !color) return null;
  const grain = num(r.grain, 0, GRAINS - 1), rough = num(r.rough, 0, 1), rise = num(r.rise, -0.5, 0.5), grit = num(r.grit, 1.5, 3), size = num(r.size, 0.5, 12), t = tags(r.tags);
  return {
    name: n, color, kind: r.kind === 3 ? 3 : 2, grain: grain === null ? 0 : Math.round(grain), rough: rough ?? 0.9, rise: rise ?? 0,
    ...(grit !== null && { grit }), ...(size !== null && { size }), ...(t.length && { tags: t }),
  };
}

/** The same for a liquid. */
export function parseLiquid(raw: unknown): LiquidDef | null {
  const r = obj(raw), n = r && name(r.name), color = r && hex(r.color), l = r && obj(r.look);
  const shallow = l && hex(l.shallow), deep = l && hex(l.deep);
  if (!r || !n || !color || !l || !shallow || !deep) return null;
  const g = Array.isArray(r.glow) ? r.glow : [], glow = hex(g[0]), power = num(g[1], 0, 20), shine = num(l.shine, 0, 2), t = tags(r.tags);
  return {
    name: n, color, low: num(r.low, 0.05, 0.6) ?? 0.2, bed: typeof r.bed === 'string' ? r.bed.slice(0, 64) : 'mud',
    ...(glow && power ? { glow: [glow, power] as [string, number] } : {}),
    look: { kind: l.kind === 'lava' ? 'lava' : 'water', shallow, deep, clear: num(l.clear, 0, 1) ?? 1, foam: num(l.foam, 0, 1) ?? 1, speed: num(l.speed, 0, 3) ?? 1, rough: num(l.rough, 0.04, 1) ?? 0.2, ...(shine ? { shine } : {}) },
    ...(t.length && { tags: t }),
  };
}

/** A set of lands as a file or a theme carries it: at most `max` of each, names that make an id, the rest left out. */
export function parseLands(raw: unknown, max = MAX_THEME_LANDS): Lands | null {
  const r = obj(raw);
  if (!r) return null;
  const read = <T>(v: unknown, parse: (x: unknown) => T | null): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, x] of Object.entries(obj(v) ?? {})) {
      if (Object.keys(out).length >= max) break;
      const d = NAME.test(k) ? parse(x) : null;
      if (d) out[k] = d;
    }
    return out;
  };
  const grounds = read(r.grounds, parseGround), liquids = read(r.liquids, parseLiquid);
  for (const k of Object.keys(liquids)) delete grounds[k]; // one name is one thing
  return Object.keys(grounds).length || Object.keys(liquids).length ? { grounds, liquids } : null;
}

export const GROUND: Record<string, Ground> = {};
export const LIQUID: Record<string, LiquidDef> = {};
/** The grounds in the order the shader's map numbers them: a number is kept for as long as its ground is here. */
export const GROUND_IDS: string[] = [];
{
  const core = parseLands(BUILT_IN, 64)!;
  Object.assign(GROUND, core.grounds);
  Object.assign(LIQUID, core.liquids);
  GROUND_IDS.push(...Object.keys(GROUND));
}

const brought = new Map<string, string[]>(), listeners = new Set<() => void>();
/** Hear when the lands there are have changed (the shaders and the board look again). Returns how to stop listening. */
export function onLands(fn: () => void): () => void { listeners.add(fn); return () => void listeners.delete(fn); }

/**
 * Bring in the lands of a theme under a namespace (`ns:name`), in place of whatever that namespace brought
 * before; null takes them out. A name the core already has is never replaced. Returns the ids now here.
 */
export function registerLands(ns: string, lands: Lands | null): string[] {
  for (const id of brought.get(ns) ?? []) {
    delete GROUND[id];
    delete LIQUID[id];
    const i = GROUND_IDS.indexOf(id);
    if (i >= 0) GROUND_IDS[i] = ''; // its number is free again, and nobody else's has moved
  }
  const ids: string[] = [];
  for (const [n, g] of Object.entries(lands?.grounds ?? {})) {
    const id = `${ns}:${n}`, free = GROUND_IDS.indexOf('');
    if (free < 0 && GROUND_IDS.length >= MAX_GROUNDS) continue;
    GROUND[id] = g;
    if (free >= 0) GROUND_IDS[free] = id; else GROUND_IDS.push(id);
    ids.push(id);
  }
  for (const [n, l] of Object.entries(lands?.liquids ?? {})) { LIQUID[`${ns}:${n}`] = l; ids.push(`${ns}:${n}`); }
  if (ids.length) brought.set(ns, ids); else brought.delete(ns);
  for (const fn of [...listeners]) fn();
  return ids;
}

/** What a game system should know about a ground or liquid ("hazard", "difficult", "deep"…): the app itself makes nothing of them. */
export const tagsOf = (id: string): string[] => (Object.hasOwn(GROUND, id) ? GROUND[id].tags : Object.hasOwn(LIQUID, id) ? LIQUID[id].tags : undefined) ?? [];
