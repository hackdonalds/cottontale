// The picture of a ground or a liquid in the library: a small slab of it, seen from the corner,
// with the surface it has on the table. Nothing is shipped for it and nothing is asked of the
// GPU: it is drawn from the same numbers the shaders read (`grain`, `size`, a liquid's `look`),
// so a theme's own lands get their pictures the same way. `landPixels` is pure — unit-test there.

import { GROUND, LIQUID, type Ground, type LiquidDef } from '../lands';

type RGB = [number, number, number];
const rgb = (hex: string): RGB => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fract = (v: number) => v - Math.floor(v);
const hash = (x: number, y: number, s = 0) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453);
/** Smooth noise, 0 to 1. */
function noise(x: number, y: number, s = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x: number, y: number, s = 0) => noise(x, y, s) * 0.6 + noise(x * 2.1, y * 2.1, s + 1) * 0.28 + noise(x * 4.3, y * 4.3, s + 2) * 0.12;
/** Stones lying side by side, as the ground's shader has them: how far to the middle of the nearest, how near the gap (0 in it), a number for the stone. */
function cells(x: number, y: number): [mid: number, gap: number, id: number] {
  const nx = Math.floor(x), ny = Math.floor(y);
  let d1 = 8, d2 = 8, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const ox = hash(nx + i, ny + j, 5), oy = hash(nx + i, ny + j, 9), rx = i + ox - (x - nx), ry = j + oy - (y - ny), d = rx * rx + ry * ry;
    if (d < d1) { d2 = d1; d1 = d; id = ox; } else if (d < d2) d2 = d;
  }
  return [Math.sqrt(d1), Math.sqrt(d2) - Math.sqrt(d1), id];
}

/** The top of a ground at a point of the slab (0 to 1 each way). A picture is small: stones and plates are drawn larger than life, so they read. */
function groundTop(g: Ground, a: number, b: number): RGB {
  let c = mul(rgb(g.color), 0.9 + 0.2 * fbm(a * 3, b * 3));
  const wob = fbm(a * 2.2 + 3, b * 2.2 + 7, 3), size = g.size ?? 1;
  const plates = (k: number) => cells(a * k + (wob - 0.5) * 0.5, b * k + 4);
  switch (g.grain) {
    case 1: { // growth: tufts, lighter and darker, and a few bright blades
      c = mul(c, 0.84 + 0.3 * noise(a * 17, b * 17, 4));
      if (hash(Math.floor(a * 30), Math.floor(b * 30), 6) > 0.9) c = mul(c, 1.16);
      break;
    }
    case 2: c = mul(c, 1 + 0.08 * Math.sin((a * 0.8 + b * 0.45) * 26 + wob * 9)); break; // sand: ripples the wind left
    case 3: { const [, gap, id] = plates(clamp(size * 1.1, 4.5, 7)); c = mul(c, 1 + (id - 0.5) * 0.5 - (1 - smooth(0.03, 0.16, gap)) * 0.55); break; } // pebbles
    case 4: { const [, gap, id] = plates(clamp(size * 1.3, 2.6, 4)); c = mul(c, 1 + (id - 0.5) * 0.12 - (1 - smooth(0, 0.07, gap)) * 0.5); break; } // dried and split
    case 5: { const [, gap, id] = plates(clamp(size * 1.8, 2.2, 3.6)); c = mul(c, 1 + (id - 0.5) * 0.34 - (1 - smooth(0.02, 0.09, gap)) * 0.6); break; } // slabs and their joints
    case 6: { // snow: blue in its hollows, a glint here and there
      c = mix(c, [c[0] * 0.7, c[1] * 0.8, c[2] * 0.98], smooth(0.58, 0.36, wob) * 0.85);
      if (hash(Math.floor(a * 26), Math.floor(b * 26), 8) > 0.975) c = mix(c, [1, 1, 1], 0.7);
      break;
    }
    case 7: { // ice: frosted over in places, pale fissures
      c = mix(c, [0.8, 0.88, 0.93], smooth(0.45, 0.7, wob) * 0.55);
      c = mix(c, [0.9, 0.95, 0.98], (1 - smooth(0, 0.06, plates(2.6)[1])) * 0.8);
      break;
    }
    case 8: { const wet = smooth(0.52, 0.36, wob); c = mix(mul(c, 1 - wet * 0.32), [0.75, 0.7, 0.62], wet * smooth(0.6, 0.8, noise(a * 9, b * 9, 2)) * 0.35); break; } // mud, standing wet
    case 9: { // fallen leaves on bare earth
      const [mid, , id] = plates(7.5);
      if (id > 0.5) c = mix(c, mix([0.36, 0.2, 0.09], [0.62, 0.42, 0.14], fract(id * 7.3)), smooth(0.42, 0.28, mid) * 0.85);
      break;
    }
    case 10: c = mul(c, 1 + 0.2 * Math.sin(a * clamp(size, 4, 6) * 6.2832 + (wob - 0.5) * 1.5)); break; // ridge and furrow
    default: c = mul(c, 1 - 0.2 * smooth(0.5, 0.7, noise(a * 9, b * 9, 2))); // bare earth: clods
  }
  return c;
}

/** The surface of a liquid: shallow at its rim and deep in the middle with foam along the edge, or a crust over the glow. */
function liquidTop(l: LiquidDef, a: number, b: number): RGB {
  const k = l.look, shallow = rgb(k.shallow), deep = rgb(k.deep), wob = fbm(a * 2.4 + 1, b * 2.4 + 5, 3);
  if (k.kind === 'lava') {
    const [mid, gap] = cells(a * 3.4 + (wob - 0.5) * 0.6, b * 3.4 + 2);
    return mix(mix(deep, rgb(l.color), smooth(0.5, 0.1, mid) * 0.25), mix(rgb(l.color), shallow, smooth(0.1, 0, gap)), smooth(0.2, 0.02, gap));
  }
  const rim = Math.min(a, b, 1 - a, 1 - b) * 2 + (wob - 0.5) * 0.25;
  let c = mix(shallow, deep, (1 - k.clear + k.clear * smooth(0.05, 0.75, rim)) * 0.9);
  // Light on the ripples (the glossier, the brighter), and foam where it meets the bank.
  const wave = Math.sin((a * 0.6 + b) * 24 + wob * 10);
  c = mix(c, [1, 1, 1], smooth(0.8, 1, wave) * (0.06 + (1 - k.rough) * 0.16 + (k.shine ?? 0) * 0.3));
  return mix(c, [1, 1, 1], smooth(0.16, 0.02, rim + noise(a * 14, b * 14, 2) * 0.1) * k.foam * 0.75);
}

/** What shows on the cut side of the slab, `d` from its top edge (0) to its foot (1). */
function groundSide(g: Ground, top: RGB, u: number, d: number): RGB {
  const under: RGB = g.grain === 3 || g.grain === 5 ? [0.42, 0.4, 0.38] : g.grain === 6 || g.grain === 7 ? [0.55, 0.65, 0.74] : [0.4, 0.28, 0.2];
  const lip = 0.16 + (noise(u * 9, 1, 7) - 0.5) * 0.12; // the turf does not end on a ruled line
  return mul(mix(mul(top, 0.86), under, smooth(lip, lip + 0.1, d)), 1 - 0.1 * noise(u * 14, d * 6, 11) - d * 0.12);
}
function liquidSide(l: LiquidDef, d: number): RGB {
  const k = l.look;
  return k.kind === 'lava' ? mix(rgb(k.shallow), rgb(k.deep), smooth(0, 0.5, d)) : mix(mix(rgb(k.shallow), [1, 1, 1], 0.25), mix(rgb(k.deep), rgb(k.shallow), 0.2), smooth(0, 0.14, d));
}

// The slab: a diamond for its top, and the two sides that face us under it.
const CX = 0.5, CY = 0.37, HW = 0.48, HH = 0.27, THICK = 0.27;
function sample(land: { ground?: Ground; liquid?: LiquidDef }, x: number, y: number): RGB | null {
  const dx = (x - CX) / HW, dy = (y - CY) / HH, ax = Math.abs(dx);
  if (ax > 1) return null;
  if (ax + Math.abs(dy) <= 1) {
    const a = (dx + dy) / 2 + 0.5, b = (dy - dx) / 2 + 0.5;
    return mul(land.ground ? groundTop(land.ground, a, b) : liquidTop(land.liquid!, a, b), 1.08 - 0.14 * (a + b) / 2);
  }
  const edge = CY + HH * (1 - ax), d = (y - edge) / THICK;
  if (dy < 0 || d < 0 || d > 1) return null;
  // Along the edge it hangs from: the left side is the nearer end of one, the right of the other.
  const u = dx < 0 ? 1 - ax : 2 - ax, a = dx < 0 ? u : 1, b = dx < 0 ? 1 : 2 - u;
  const side = land.ground ? groundSide(land.ground, groundTop(land.ground, a, b), u * 1.4, d) : liquidSide(land.liquid!, d);
  return mul(side, dx < 0 ? 0.82 : 0.62);
}

/** The picture as `n × n` RGBA pixels, clear around the slab. */
export function landPixels(land: { ground?: Ground; liquid?: LiquidDef }, n: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(n * n * 4);
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    let r = 0, g = 0, b = 0, hit = 0;
    for (let s = 0; s < 4; s++) { // four looks a pixel: the slab's edges come out soft
      const c = sample(land, (px + 0.25 + (s & 1) * 0.5) / n, (py + 0.25 + (s >> 1) * 0.5) / n);
      if (c) { r += c[0]; g += c[1]; b += c[2]; hit++; }
    }
    if (!hit) continue;
    const i = (py * n + px) * 4;
    out[i] = (r / hit) * 255; out[i + 1] = (g / hit) * 255; out[i + 2] = (b / hit) * 255; out[i + 3] = hit * 63.75;
  }
  return out;
}

const SIDE = 96;
const drawn = new Map<string, { of: string; url: string }>();
/** The CSS that shows a ground or a liquid by its id, or null for anything else (and where there is nothing to draw on). */
export function landThumb(id: string): string | null {
  const ground = Object.hasOwn(GROUND, id) ? GROUND[id] : undefined, liquid = ground ? undefined : Object.hasOwn(LIQUID, id) ? LIQUID[id] : undefined;
  if ((!ground && !liquid) || typeof document === 'undefined') return null;
  const of = JSON.stringify(ground ?? liquid);
  let had = drawn.get(id);
  if (had?.of !== of) { // not drawn yet, or a theme brought another land under this name
    if (had) URL.revokeObjectURL(had.url);
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d');
    if (!g) return null;
    canvas.width = canvas.height = SIDE;
    const px = g.createImageData(SIDE, SIDE);
    px.data.set(landPixels({ ground, liquid }, SIDE));
    g.putImageData(px, 0, 0);
    // A short address for it, not the picture itself: the rail compares what it drew as text.
    const bin = atob(canvas.toDataURL('image/png').split(',')[1]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    had = { of, url: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) };
    drawn.set(id, had);
  }
  return `background-image:url(${had.url});background-size:contain;background-repeat:no-repeat;background-position:center`;
}
