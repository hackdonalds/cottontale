// Panoramas: the world around the table as a 360° photograph. Pure (no three.js, no DOM):
// the format, reading untrusted ones, and the geometry and arithmetic the view and the
// make-your-own page share. `worldview.ts` draws one; `ui/skyPage.ts` is where they are picked and made.
//
// A panorama is an equirectangular picture (twice as wide as it is high: across is all the way
// round, up and down is from straight up to straight down). It is drawn as a *grounded* sky: a
// sphere centred `height` cells above the table whose lower half is pressed flat onto the ground,
// so the photo's own ground lies under the table in perspective and its far land and sky stand
// round it. The same picture lights the scene (reflections, the light from all around) and the
// sun is put where the photo's sun is.
//
// The ones on offer are files (public/skies/<id>.json + .webp, listed in index.json). A table's
// own are `pano:<id>` (table-wide), the picture a blob reference (blob.ts). A board says which it
// shows in `at:world`: a panorama's id, or `table` for the plain wooden table in the dark.

import type { BlobRef } from './blob';
import { parseRef } from './blob';

export const PANO_FORMAT = 1;
/** The plain wooden table, no world around it. */
export const TABLE = 'table';
/** What a board without a world of its own shows. */
export const DEFAULT_PANO = 'lilienstein';
export const MAX_OWN_PANOS = 8;
/** The picture: at most this wide (and half as high), and this heavy. */
export const PANO_W = 2048, PANO_BYTES = 1.5 * 1024 * 1024, THUMB_W = 512, THUMB_BYTES = 64 * 1024, TILE_W = 512, TILE_BYTES = 160 * 1024;
export const LIGHTS = ['day', 'dusk', 'night'] as const;
export type PanoLight = typeof LIGHTS[number];

export interface Panorama {
  v: number;
  id: string;
  name: string;
  /** Who made the photograph, shown small under it. */
  credit?: string;
  /** Where the picture is: a path beside the preset's file, or a blob of the table's. */
  file?: string;
  ref?: BlobRef;
  thumb?: string;
  thumbRef?: BlobRef;
  /** A square of the photo's own ground seen from straight above (`groundTile`), laid under the table for detail; and how many cells one covers. */
  tile?: string;
  tileRef?: BlobRef;
  tileSize: number;
  /** Turned this many degrees about the up axis. */
  turn: number;
  /** How far above the ground the photo was taken, in cells: larger spreads its ground wider under the table. */
  height: number;
  /** How bright the picture is drawn (1 as it is). */
  exposure: number;
  /** Which of the app's lights goes with it (sun strength and colour, how much firelight shows). */
  light: PanoLight;
  /** Where the sun is in the picture: [x, y, z], a direction in the picture's own frame (y up). None: no sun to speak of. */
  sun?: [number, number, number];
  /** The picture's colours, measured when it was made: overhead, at the horizon, the ground. Used before it has loaded, and for the haze and the light. */
  sky: string;
  horizon: string;
  ground: string;
}

const HEX = /^#[0-9a-f]{6}$/;
const ID = /^[a-z0-9][a-z0-9_:-]{0,63}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, min: number, max: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt);
const hex = (v: unknown, dflt: string): string => (typeof v === 'string' && HEX.test(v.toLowerCase()) ? v.toLowerCase() : dflt);
/** A path beside the preset's own file: a plain name, never anywhere else. */
const FILE = /^[a-z0-9][a-z0-9_.-]{0,80}\.(webp|jpg|jpeg|png)$/;

export const isPanoId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** Read a panorama somebody else wrote. Null if it is not one; otherwise only what this app understands, clamped. */
export function parsePanorama(raw: unknown): Panorama | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = text(r.id, 64), name = text(r.name, 32);
  if (r.v !== PANO_FORMAT || !ID.test(id) || id === TABLE || !name) return null;
  const file = typeof r.file === 'string' && FILE.test(r.file) ? r.file : undefined;
  const ref = parseRef(r.ref, PANO_BYTES) ?? undefined;
  if (!file && !ref) return null; // a panorama is its picture
  const thumb = typeof r.thumb === 'string' && FILE.test(r.thumb) ? r.thumb : undefined;
  const thumbRef = parseRef(r.thumbRef, THUMB_BYTES) ?? undefined;
  const tile = typeof r.tile === 'string' && FILE.test(r.tile) ? r.tile : undefined;
  const tileRef = parseRef(r.tileRef, TILE_BYTES) ?? undefined;
  let sun: [number, number, number] | undefined;
  if (Array.isArray(r.sun) && r.sun.length === 3 && r.sun.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    const [x, y, z] = r.sun as number[], l = Math.hypot(x, y, z);
    if (l > 1e-6) sun = [round3(x / l), round3(y / l), round3(z / l)];
  }
  const credit = text(r.credit, 64);
  return {
    v: PANO_FORMAT, id, name,
    ...(credit && { credit }),
    ...(file ? { file } : { ref }),
    ...(thumb && file && { thumb }),
    ...(thumbRef && !file && { thumbRef }),
    ...(tile && file && { tile }),
    ...(tileRef && !file && { tileRef }),
    tileSize: Math.round(num(r.tileSize, 0.5, 16, 2.5) * 10) / 10,
    turn: Math.round(((num(r.turn, -3600, 3600, 0) % 360) + 360) % 360),
    height: Math.round(num(r.height, 2, 80, 14) * 10) / 10,
    exposure: Math.round(num(r.exposure, 0.25, 4, 1) * 100) / 100,
    light: (LIGHTS as readonly string[]).includes(r.light as string) ? (r.light as PanoLight) : 'day',
    ...(sun && { sun }),
    sky: hex(r.sky, '#7f9fc4'),
    horizon: hex(r.horizon, '#c6d2dc'),
    ground: hex(r.ground, '#6b7a4e'),
  };
}
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** The table's own, read from its `pano:*` rows: at most MAX_OWN_PANOS, the rest left out. */
export const panoKey = (id: string): string => `pano:${id}`;
export function readOwnPanos(rows: Iterable<[key: string, raw: unknown]>): Map<string, Panorama> {
  const out = new Map<string, Panorama>();
  for (const [key, raw] of rows) {
    if (out.size >= MAX_OWN_PANOS) break;
    const p = parsePanorama(raw);
    if (p && !p.file && key === panoKey(p.id)) out.set(p.id, p);
  }
  return out;
}

/** What a board shows: what it says if that is something this device knows of, else its theme's, else the default. */
export function worldOf(stored: unknown, theme: unknown, known: (id: string) => boolean): string {
  for (const w of [stored, theme]) if (w === TABLE || (isPanoId(w) && known(w))) return w as string;
  return known(DEFAULT_PANO) ? DEFAULT_PANO : TABLE;
}

/** An id for a new panorama of this device's own: `<who>:<slug>`, unlike any already taken. */
export function ownPanoId(me: string, name: string, taken: (id: string) => boolean): string {
  const who = (me.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'gm');
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'sky';
  let id = `${who}:${slug}`;
  for (let i = 2; taken(id); i++) id = `${who}:${slug}-${i}`;
  return id;
}

// ---- directions --------------------------------------------------------------------------

/** Where a direction (y up) falls in an equirectangular picture, 0..1 across and 0..1 from the top: as three.js reads one. */
export function dirToUv(x: number, y: number, z: number): [u: number, v: number] {
  const l = Math.hypot(x, y, z) || 1;
  return [Math.atan2(z, x) / (2 * Math.PI) + 0.5, 0.5 - Math.asin(Math.max(-1, Math.min(1, y / l))) / Math.PI];
}
/** And back: the direction a point of the picture looks in. */
export function uvToDir(u: number, v: number): [number, number, number] {
  const a = (u - 0.5) * 2 * Math.PI, e = (0.5 - v) * Math.PI;
  return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)];
}
/** A direction turned `deg` degrees about the up axis, the same way the view turns the picture. */
export function turnDir([x, y, z]: readonly number[], deg: number): [number, number, number] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - z * s, y, x * s + z * c];
}
/** The sun as two angles (degrees round from the picture's left edge, and up from the horizon) and back: the make-your-own page's two dials. */
export function sunAngles(sun: readonly number[]): [round: number, up: number] {
  const [u, v] = dirToUv(sun[0], sun[1], sun[2]);
  return [Math.round(u * 360) % 360, Math.round((0.5 - v) * 180)];
}
export function sunFromAngles(round: number, up: number): [number, number, number] {
  const d = uvToDir((((round % 360) + 360) % 360) / 360, 0.5 - Math.max(-10, Math.min(90, up)) / 180);
  return [round3(d[0]), round3(d[1]), round3(d[2])];
}

// ---- the grounded sphere ------------------------------------------------------------------

/**
 * The sphere a panorama is drawn on: centred `height` above the ground, `radius` round. Where it
 * would go below the ground it is pressed onto it (along the line from its centre, so each point
 * still looks the same way into the picture). Near the horizon, where the ground is further than
 * the radius, the sphere is left as it is. `positions` are x, y, z; the ground is y = 0.
 */
export function groundedSphere(radius: number, height: number, around = 64, rows = 48): { positions: Float32Array; index: Uint32Array } {
  const cols = around + 1, positions = new Float32Array(cols * (rows + 1) * 3);
  for (let i = 0; i <= rows; i++) {
    // Rows bunched towards the horizon and the ground, where the picture changes most on screen.
    const t = i / rows, e = (Math.PI / 2) * Math.sign(0.5 - t) * Math.pow(Math.abs(1 - 2 * t), 1.4);
    for (let j = 0; j < cols; j++) {
      const a = (j / around) * 2 * Math.PI, dx = Math.cos(e) * Math.cos(a), dy = Math.sin(e), dz = Math.cos(e) * Math.sin(a);
      const r = dy < 0 ? Math.min(radius, height / -dy) : radius;
      positions.set([dx * r, height + dy * r, dz * r], (i * cols + j) * 3);
    }
  }
  const index = new Uint32Array(rows * around * 6);
  let p = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
      index.set([a, b, c, b, d, c], p);
      p += 6;
    }
  }
  return { positions, index };
}

// ---- a photo that is not a panorama ------------------------------------------------------

/** Is a picture of this size a 360° panorama already? (Twice as wide as high, give or take.) */
export const isEquirect = (w: number, h: number): boolean => h > 0 && Math.abs(w / h - 2) < 0.06;

/**
 * Where an ordinary photo goes when it is wrapped round the table to make a panorama of
 * `W`×`H`: copies side by side (every other one mirrored, so they meet without a seam) going
 * all the way round, scaled so the photo covers `cover` of the panorama's height, with the
 * photo's horizon (`horizon`, 0 top .. 1 bottom of the photo) laid on the panorama's. What is
 * above and below the photo is filled from its top and bottom edges.
 */
export function wrapLayout(w: number, h: number, W: number, H: number, horizon = 0.5, cover = 0.5): { copies: number; cw: number; ch: number; y: number } {
  const ch = Math.max(1, Math.round(H * cover));
  const natural = (w * ch) / h;
  const copies = Math.max(1, Math.round(W / natural));
  // An even count, so the mirrored copies also meet where the picture wraps round.
  const even = copies % 2 && copies > 1 ? copies + 1 : copies;
  return { copies: even, cw: W / even, ch, y: Math.round(H / 2 - horizon * ch) };
}

// ---- measuring a picture -----------------------------------------------------------------

/** What a picture's pixels say about it (rgba, sRGB, `w`×`h`, equirectangular): its colours, and where the sun is if it has one. */
export function measure(px: Uint8ClampedArray, w: number, h: number): Pick<Panorama, 'sky' | 'horizon' | 'ground' | 'light'> & { sun?: [number, number, number] } {
  const band = (v0: number, v1: number): [number, number, number] => {
    const acc = [0, 0, 0];
    let n = 0;
    for (let y = Math.floor(v0 * h); y < Math.ceil(v1 * h); y++) {
      for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; acc[0] += px[i]; acc[1] += px[i + 1]; acc[2] += px[i + 2]; n++; }
    }
    return acc.map((c) => c / Math.max(1, n)) as [number, number, number];
  };
  const toHex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
  const sky = band(0.05, 0.3), horizon = band(0.45, 0.5), ground = band(0.6, 0.8);
  // The sun: the brightest patch above the horizon, if it is much brighter than the sky around it.
  let best = 0, bx = 0, by = 0, mean = 0, n = 0;
  const step = Math.max(1, Math.floor(w / 512));
  for (let y = 0; y < h / 2; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4, l = px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722;
      mean += l; n++;
      if (l > best) { best = l; bx = x; by = y; }
    }
  }
  mean /= Math.max(1, n);
  const lum = (c: number[]) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  const dark = lum(sky) < 40, warm = horizon[0] > horizon[2] * 1.25 && lum(horizon) > 60;
  const sunny = best > 235 && best > mean * 1.6;
  return {
    sky: toHex(sky), horizon: toHex(horizon), ground: toHex(ground),
    light: dark ? 'night' : warm || (sunny && by / h > 0.38) ? 'dusk' : 'day',
    ...(sunny && { sun: uvToDir((bx + 0.5) / w, (by + 0.5) / h).map(round3) as [number, number, number] }),
  };
}

/** The panoramas on offer: `<dir>/index.json` lists them, one `<id>.json` each. A missing or broken one is skipped. */
export async function loadPanoramas(dir: string, get: (url: string) => Promise<unknown> = async (url) => (await fetch(url)).json()): Promise<Panorama[]> {
  const list = await get(`${dir}/index.json`).catch(() => null);
  if (!Array.isArray(list)) return [];
  const names = list.filter((n): n is string => typeof n === 'string' && /^[a-z0-9_-]+$/.test(n)).slice(0, 64);
  const all = await Promise.all(names.map((n) => get(`${dir}/${n}.json`).then(parsePanorama, () => null)));
  return all.filter((p): p is Panorama => !!p && !!p.file);
}
/** Where a preset's picture is: the full one, or (for the Fast tier) the smaller one made beside it. */
export const presetUrl = (dir: string, file: string, small = false): string => `${dir}/${small ? file.replace(/\.(\w+)$/, '-1k.$1') : file}`;

// ---- the ground under the table, from straight above ----------------------------------------

/**
 * A square of the ground round the photographer, as it would look from straight above: for each
 * pixel of the tile, the spot of ground it stands for is found (the camera one unit up, the square
 * `reach` units across, its middle `away` units out at `azimuth` degrees), and the panorama is read
 * where it looks at that spot. Straight down the panorama is smeared; this is not. `src` is rgba of a
 * `w`×`h` equirectangular picture; the result is rgba of `size`×`size`.
 */
export function groundTile(src: Uint8ClampedArray, w: number, h: number, size: number, azimuth = 0, away = 1.3, reach = 1.6): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4), a = (azimuth * Math.PI) / 180, ax = Math.cos(a), az = Math.sin(a);
  const read = (x: number, y: number, c: number) => src[(Math.min(h - 1, Math.max(0, y)) * w + ((x % w) + w) % w) * 4 + c];
  for (let t = 0; t < size; t++) {
    for (let s = 0; s < size; s++) {
      const along = away + ((t + 0.5) / size - 0.5) * reach, across = ((s + 0.5) / size - 0.5) * reach;
      const [u, v] = dirToUv(ax * along - az * across, -1, az * along + ax * across);
      const fx = u * w - 0.5, fy = v * h - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), dx = fx - x0, dy = fy - y0, o = (t * size + s) * 4;
      for (let c = 0; c < 3; c++) {
        out[o + c] = (read(x0, y0, c) * (1 - dx) + read(x0 + 1, y0, c) * dx) * (1 - dy) + (read(x0, y0 + 1, c) * (1 - dx) + read(x0 + 1, y0 + 1, c) * dx) * dy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}
/** Which way to look for the tile: across from the sun, where the photographer's own shadow is not. */
export const tileAzimuth = (sun?: readonly number[]): number => (sun ? (sunAngles(sun)[0] - 180 + 90 + 360) % 360 : 0);
