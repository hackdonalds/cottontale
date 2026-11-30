// What open ground looks like close to: where one ground gives way to another, and the
// surface of each.
//
// The mesh (terrain.ts) only knows the lie of the land. Which ground a spot is made of is
// read here, for every pixel, from a small map of the table (one texel a cell), so the line
// between grass and sand is not ruled along the grid: it wanders, grass creeps out over
// dirt, pebbles stand proud of sand. Each ground then draws its own surface: ripples in
// sand, cracks in clay, stones in gravel, frost and fissures in ice. All of it is worked
// out in the shader from the one detail pattern the kit already has: no pictures are shipped.
import * as THREE from 'three';
import { type GroundMap } from './terrain';
import { GROUND, GROUND_IDS, MAX_GROUNDS, onLands } from './lands';

export { MAX_GROUNDS };

const blank = (): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
};
const MAP = { value: blank() };
/** Where the map lies on the table: the cell of its first texel, and how many cells it is across and deep. */
const AT = { value: new THREE.Vector4(0, 0, 1, 1) };
/** For each ground: its colour and what its surface is made of; then its grain, how rough, and how it stands against its neighbours. */
const COL = { value: Array.from({ length: MAX_GROUNDS }, () => new THREE.Vector4(0.5, 0.5, 0.5, 2)) };
const LOOK = { value: Array.from({ length: MAX_GROUNDS }, () => new THREE.Vector4(0, 0.9, 0, 0)) };
/** How many stones, plates or furrows of each grain go to a cell, where a ground does not say. */
const SIZES = [1, 1, 1, 6.5, 2.8, 1.7, 1, 1.3, 1, 9, 5];
function palette(): void {
  const c = new THREE.Color();
  GROUND_IDS.slice(0, MAX_GROUNDS).forEach((id, i) => {
    const g = GROUND[id];
    if (!g) return; // a number nobody holds just now
    c.set(g.color); // (as the renderer reads a material's colour: the numbers the light is worked out in)
    COL.value[i].set(c.r, c.g, c.b, g.grit ?? g.kind);
    LOOK.value[i].set(g.grain, g.rough, g.rise, g.size ?? SIZES[g.grain] ?? 1);
  });
}
palette();
onLands(palette);

/** Hand the shader the map of a newly built ground. */
export function setGroundMap(map: GroundMap): void {
  MAP.value.dispose();
  const t = new THREE.DataTexture(map.data, map.w, map.h, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  MAP.value = t;
  AT.value.set(map.x0, map.z0, map.w, map.h);
}

/** Stones lying side by side, for any shader that wants them: `gCells` and the dice it rolls, `gHash`. */
export const CELLS = /* glsl */ `
// (Without sine: the same on every GPU, however far from the middle of the table. After David Hoskins, MIT.)
vec2 gHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Stones lying side by side: how far to the middle of the nearest, how near the gap between two (0 in it), and a number for the stone.
vec3 gCells(vec2 p) {
  vec2 n = floor(p), f = p - n;
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)), o = gHash(n + g), r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = o.x; } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2) - sqrt(d1), id);
}`;

const HEAD = /* glsl */ `
uniform sampler2D groundMap;
uniform vec4 groundAt;
uniform vec4 groundCol[${MAX_GROUNDS}];
uniform vec4 groundLook[${MAX_GROUNDS}];
varying vec4 vOver;
float gKind;
float gRough = -1.0;
float gBump = 0.0;
// From the middle of one cell to the middle of the next: as terrain.ts shapes the bank between them.
float gEase(float f) {
  float t = clamp((f - 0.2) / 0.6, 0.0, 1.0);
  return t + (t * t * (3.0 - 2.0 * t) - t) * 0.6;
}
${CELLS}`;

const PAINT = /* glsl */ `
gKind = vKind;
{
  vec2 gp = vDetailPos.xz;
  vec3 gMid = texture2D(detailMap, gp * 0.21 + 0.13).rgb;
  vec3 gWob = texture2D(detailMap, gp * 0.047 + 0.61).rgb;
  // How much of a cell one pixel covers: detail finer than a pixel or two is faded to its average, not
  // left to flicker as the camera moves, and stones too small to see are not worked out at all.
  float gPx = max(fwidth(gp.x), fwidth(gp.y));
  float gWet = 0.0;
  // Which cells this spot lies between. The line is not drawn where the grid has it: it wanders.
  vec2 gc = gp + (gWob.gb - 0.5) * 0.6 + (gMid.gb - 0.5) * 0.14 - 0.5;
  vec2 g0 = floor(gc);
  vec2 gt = vec2(gEase(gc.x - g0.x), gEase(gc.y - g0.y));
  float hs[4];
  vec4 cs[4];
  vec4 ls[4];
  float top = 0.0;
  for (int i = 0; i < 4; i++) {
    hs[i] = 0.0;
    vec2 o = vec2(float(i & 1), float(i >> 1));
    ivec2 tc = ivec2(g0 + o - groundAt.xy);
    float w = (o.x > 0.5 ? gt.x : 1.0 - gt.x) * (o.y > 0.5 ? gt.y : 1.0 - gt.y);
    if (w <= 0.001 || tc.x < 0 || tc.y < 0 || tc.x >= int(groundAt.z) || tc.y >= int(groundAt.w)) continue;
    vec4 m = texelFetch(groundMap, tc, 0);
    int id = int(m.r * 255.0 + 0.5);
    // Not ground, or ground on the far side of a cliff: neither has a say here.
    if (id >= ${MAX_GROUNDS} || abs(m.g * 255.0 - vDetailPos.y) > 1.6) continue;
    cs[i] = groundCol[id];
    ls[i] = groundLook[id];
    // Under water, and on land beside it up to a little over where it lies, the ground is wet. Blue: how far over
    // this cell's ground water stands; alpha: how far this cell's ground stands over the water beside it (sixteenths).
    float sea = m.b < 0.999 ? (m.g + m.b / 16.0) * 255.0 : m.a < 0.999 ? (m.g - m.a / 16.0) * 255.0 : -1e4;
    gWet += w * smoothstep(0.65, 0.3, vDetailPos.y - sea);
    // Each ground stands a little higher here and lower there, and the one that stands highest shows.
    float n = (id & 1) == 0 ? gMid.g : gMid.b;
    hs[i] = w * max(0.05, 1.0 + (n - 0.5) * 1.8 + ls[i].z);
    top = max(top, hs[i]);
  }
  if (top > 0.0) {
    float sum = 0.0, kk = 0.0, rr = 0.0;
    vec3 col = vec3(0.0);
    float pw[11];
    for (int i = 0; i < 11; i++) pw[i] = 0.0;
    // Stones, plates and furrows are the size of whichever ground has most say here.
    float most = 0.0, size = 1.0;
    for (int i = 0; i < 4; i++) {
      float b = hs[i] - top * 0.66;
      if (b <= 0.0) continue;
      if (ls[i].x > 2.5 && b > most) { most = b; size = ls[i].w; }
      sum += b;
      col += b * cs[i].rgb;
      kk += b * cs[i].a;
      rr += b * ls[i].y;
      pw[int(ls[i].x + 0.5)] += b;
    }
    col /= sum; kk /= sum; rr /= sum;
    for (int i = 0; i < 11; i++) pw[i] /= sum;
    float bump = 0.0;
    // The wet edge wanders like every other border, and the ground drinks it in unevenly.
    gWet = smoothstep(0.2, 0.6, gWet + (gMid.g - 0.5) * 0.5);
    // Bare earth: clods, a little darker.
    col *= 1.0 - pw[0] * 0.16 * smoothstep(0.52, 0.7, gMid.g);
    // Sand: ripples the wind left, never quite straight: a long gentle side to windward and a short steep
    // one in its lee. They stand on the rises and smooth out in the hollows and where the sand is wet.
    float rs = fract((gp.x * 0.8 + gp.y * 0.45) * 1.75 + gWob.g * 1.43);
    float rip = rs < 0.75 ? rs / 0.75 : (1.0 - rs) * 4.0;
    rip = (rip * rip * (3.0 - 2.0 * rip) * 2.0 - 1.0) * smoothstep(0.25, 0.5, gMid.g) * (1.0 - gWet) * (1.0 - smoothstep(0.12, 0.35, gPx * 1.6));
    col *= 1.0 + pw[2] * 0.08 * rip;
    bump += pw[2] * rip * 0.014;
    // Gravel, clay, rock and ice are all stones or plates with gaps between: of different sizes.
    float plates = pw[3] + pw[4] + pw[5] + pw[7] + pw[9];
    // How many pixels across a stone is: below about two it fades to what a stone looks like on average.
    float gSee = 1.0 - smoothstep(0.25, 0.7, gPx * size);
    vec3 flat_ = col * (1.0 - pw[3] * 0.17 - pw[4] * 0.04 - pw[5] * 0.12);
    if (plates > 0.02 && gSee <= 0.0) col = flat_;
    else if (plates > 0.02) {
      float pb = bump;
      vec3 v = gCells(gp * size + (gMid.gb - 0.5) * 0.6);
      float gap = 1.0 - smoothstep(0.02, 0.11, v.y), crack = 1.0 - smoothstep(0.0, 0.035, v.y), joint = 1.0 - smoothstep(0.015, 0.06, v.y);
      col *= 1.0 + pw[3] * ((v.z - 0.5) * 0.5 - gap * 0.6); // pebbles, each its own shade, dark between
      bump += pw[3] * ((0.5 - v.x) * 0.02 - gap * 0.03);
      col *= 1.0 + pw[4] * ((v.z - 0.5) * 0.12 - crack * 0.5); // clay, dried and split
      bump -= pw[4] * crack * 0.02;
      col *= 1.0 + pw[5] * ((v.z - 0.5) * 0.34 - joint * 0.62); // slabs of rock, and the joints between them
      bump -= pw[5] * joint * 0.04;
      col = mix(col, vec3(0.86, 0.93, 0.97), pw[7] * crack * 0.8); // fissures in ice show pale
      // Fallen leaves: most cells are bare earth, some a leaf, brown through ochre to rust.
      vec3 leaf = mix(vec3(0.36, 0.2, 0.09), vec3(0.58, 0.4, 0.14), fract(v.z * 7.3));
      col = mix(col, leaf, pw[9] * step(0.62, v.z) * smoothstep(0.4, 0.28, v.x) * 0.8);
      col = mix(flat_, col, gSee);
      bump = mix(pb, bump, gSee);
    }
    // Ploughed land: ridge and furrow, the furrows in shadow.
    float row = sin(gp.x * size * 6.2832 + (gWob.g - 0.5) * 1.5) * (1.0 - smoothstep(0.12, 0.35, gPx * size));
    col *= 1.0 + pw[10] * row * 0.16;
    bump += pw[10] * row * 0.025;
    // Snow: blue in its hollows, and here and there a glint.
    col = mix(col, col * vec3(0.7, 0.8, 0.98), pw[6] * smoothstep(0.58, 0.36, gWob.g * 0.6 + gMid.g * 0.4) * 0.85);
    bump += pw[6] * (gWob.g - 0.5) * 0.06;
    float glint = step(0.992, gHash(floor(gp * 70.0)).x) * (1.0 - smoothstep(0.3, 0.8, gPx * 70.0));
    col += pw[6] * glint * 0.35;
    // Ice: clear and dark in places, frosted over in others.
    float frost = smoothstep(0.45, 0.7, gMid.b * 0.6 + gWob.g * 0.4);
    col = mix(col, vec3(0.8, 0.88, 0.93), pw[7] * frost * 0.55);
    rr += pw[7] * frost * 0.4;
    // Mud: standing wet in its low places.
    float wet = smoothstep(0.5, 0.36, gWob.g * 0.5 + gMid.g * 0.5);
    col *= 1.0 - pw[8] * wet * 0.3;
    rr -= pw[8] * wet * 0.5;
    // What the lie of the land adds (earth on a bank, rock where it is steep, a trodden path, a damp shore) comes in patches too.
    float a = clamp(vOver.a * (0.55 + gMid.b), 0.0, 1.0);
    a = mix(smoothstep(0.05, 0.8, a), 1.0, step(0.995, vOver.a));
    diffuseColor.rgb = diffuse * mix(col, vOver.rgb, a);
    gKind = mix(kk, 2.0, a);
    gRough = mix(clamp(rr, 0.04, 1.0), 0.92, a);
    gBump = bump * (1.0 - a);
    // Wet ground is darker and shines: under the water, and the strip above it that the water wicks into.
    diffuseColor.rgb *= 1.0 - gWet * 0.42;
    gRough = mix(gRough, 0.3, gWet);
  }
  // Rock faces and cut banks (a face is all its own paint): thin beds lying across them, some standing
  // proud, and dark streaks run down from the brow where water has seeped for years.
  float gFace = step(0.999, vOver.a) * (1.0 - smoothstep(0.35, 0.6, abs(normalize(vDetailDir).y)));
  if (gFace > 0.0) {
    vec3 at = vDetailPos;
    vec2 across = normalize(vDetailDir.xz + 1e-4);
    float along = dot(at.xz, vec2(-across.y, across.x));
    // (The wood channel is long streaks: laid along the face, they are beds a level apart and laminae within them.)
    float lam = texture2D(detailMap, vec2(along * 0.02 + 0.41, at.y * 0.5 + (gWob.g - 0.5) * 0.04)).r;
    float bed = smoothstep(0.35, 0.65, lam);
    float seep = smoothstep(0.55, 0.75, texture2D(detailMap, vec2(along * 1.3, at.y * 0.06 + 0.2)).b) * smoothstep(0.4, 0.6, gWob.b);
    diffuseColor.rgb *= mix(1.0, (0.9 + 0.2 * bed) * (1.0 - seep * 0.4), gFace * (1.0 - smoothstep(0.08, 0.25, gPx * 1.7)));
    gBump += (bed - 0.5) * 0.03 * gFace;
  }
}`;

/**
 * Teach the ground's material (already given `withDetail(mat, true)`) to read the map. The geometry needs
 * `over` for each vertex: the colour the lie of the land lays over the ground there, and how much of it.
 */
export function withGround<T extends THREE.MeshStandardMaterial>(mat: T): T {
  const detail = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    detail.call(mat, shader, renderer);
    shader.uniforms.groundMap = MAP;
    shader.uniforms.groundAt = AT;
    shader.uniforms.groundCol = COL;
    shader.uniforms.groundLook = LOOK;
    const must = (src: string, find: string, put: string): string => {
      if (!src.includes(find)) throw new Error(`ground shader: nothing to hang on to at "${find}"`);
      return src.replace(find, put);
    };
    shader.vertexShader = must(must(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec4 over;\nvarying vec4 vOver;'),
      '#include <begin_vertex>', '#include <begin_vertex>\nvOver = over;');
    // Everything after this that asks what the surface is made of is told what the map says, not what the vertex does.
    let f = shader.fragmentShader.split('vKind').join('gKind');
    f = must(f, 'varying float gKind;', 'varying float vKind;');
    f = must(f, 'void main() {', `${HEAD}\nvoid main() {`);
    f = must(f, 'float glow = step(6.5, gKind);', `${PAINT}\nfloat glow = step(6.5, gKind);`);
    f = must(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (gRough >= 0.0) roughnessFactor = gRough;');
    f = must(f, 'float dent = ', 'float dent = gBump + ');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => 'kit-relief-terrain-ground';
  return mat;
}
