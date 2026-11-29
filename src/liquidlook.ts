// What a liquid looks like: the shaders for the sheets liquid.ts lays out.
//
// Water is clear where it is shallow (the bed shows through), dark where it is deep, edged
// with foam where it meets the land, and never still: two layers of ripples drift across
// each other and catch the light of the room. Lava is a dark crust in plates, drifting,
// with the glow of what is underneath showing in the cracks between them. Both move by the
// clock handed to `setLiquidClock`, so a table that is not being drawn costs nothing.
import * as THREE from 'three';
import { detailMap } from './kit';
import { CELLS } from './groundlook';
import type { LiquidDef } from './lands';

const CLOCK = { value: 0 };
/** The time, in seconds, that liquids are drawn at. Leave it be and they lie still. */
export function setLiquidClock(seconds: number): void { CLOCK.value = seconds; }

/** How many figures can be seen standing in a liquid at once. */
export const MAX_WADERS = 6;
/** Where each stands (x, z), the level of the liquid it stands in, and how wide it is (0: nobody). */
const WADERS = { value: Array.from({ length: MAX_WADERS }, () => new THREE.Vector4(0, 0, 0, 0)) };
export function setWaders(list: [x: number, z: number, level: number, width: number][]): void {
  WADERS.value.forEach((v, i) => { const w = list[i]; if (w) v.set(w[0], w[1], w[2], w[3]); else v.set(0, 0, 0, 0); });
}

const VERT_HEAD = /* glsl */ `
attribute float depth;
attribute float fall;
uniform float liquidClock;
varying float vDepth;
varying float vFall;
varying vec3 vAt;`;
const VERT = (swell: number) => /* glsl */ `
vDepth = depth;
vFall = fall;
// A slow swell, out where there is depth for one.
transformed.y += (sin(position.x * 1.3 + liquidClock * 1.1) + sin(position.z * 1.7 + liquidClock * 0.9 + 1.0)) * ${swell.toFixed(4)} * (1.0 - step(0.25, fall)) * smoothstep(0.0, 0.5, depth);
vAt = transformed;`;

const FRAG_HEAD = /* glsl */ `
uniform sampler2D detailMap;
uniform float liquidClock;
uniform vec4 waders[${MAX_WADERS}];
uniform vec3 shallow;
uniform vec3 deep;
// How see-through, how much foam, how fast it moves, how much it shines of itself.
uniform vec4 mood;
varying float vDepth;
varying float vFall;
varying vec3 vAt;
float lWave = 0.5;
${CELLS}`;

const WATER = /* glsl */ `
{
  float t = liquidClock * mood.z;
  vec2 p = vAt.xz;
  float n1 = texture2D(detailMap, p * 0.13 + vec2(t * 0.011, t * 0.006)).g;
  float n2 = texture2D(detailMap, p * 0.2 - vec2(t * 0.016, -t * 0.01)).b;
  lWave = n1 * 0.6 + n2 * 0.4;
  float d = max(vDepth, 0.0);
  // Clear over the shallows, its own colour as the bed falls away.
  vec3 c = mix(shallow, deep, 1.0 - exp(-d * 1.5));
  float a = mix(1.0 - mood.x * 0.7, 1.0 - mood.x * 0.07, 1.0 - exp(-d * 2.0));
  // Whoever stands in it sends rings out.
  float rings = 0.0;
  for (int i = 0; i < ${MAX_WADERS}; i++) {
    vec4 w = waders[i];
    if (w.w <= 0.0 || abs(w.z - vAt.y) > 0.3) continue;
    float r = distance(p, w.xy) - w.w;
    rings += sin(r * 16.0 - t * 3.2) * exp(-max(r, 0.0) * 2.6) * step(-0.05, r);
  }
  lWave += rings * 0.5;
  // Foam where it laps the land: a line that comes and goes.
  float lap = vDepth + (lWave - 0.5) * 0.14 + sin(t * 0.9 + p.x * 2.1 + p.y * 3.3) * 0.02;
  float foam = smoothstep(0.17, 0.03, lap) * smoothstep(0.3, 0.55, texture2D(detailMap, p * 0.9 + t * 0.02).g + 0.12);
  foam = max(foam, smoothstep(0.55, 0.95, rings) * 0.6) * mood.y;
  if (vFall > 0.25) {
    // Falling: streaks that run down, white where it breaks at the foot.
    float streak = texture2D(detailMap, vec2((p.x + p.y) * 0.9, vAt.y * 0.16 + t * 0.22)).g;
    float over = smoothstep(0.25, 1.0, vFall);
    c = mix(c, mix(shallow * 1.15, mix(shallow * 1.5, vec3(1.0), mood.y), smoothstep(0.42, 0.7, streak)), over);
    a = mix(a, 0.88, over);
    foam = max(foam, over * smoothstep(0.35, 0.0, vDepth) * 0.9 * mood.y);
  }
  c = mix(c, vec3(0.96, 0.98, 1.0), foam * 0.88);
  a = max(a, foam * 0.92);
  // (The land hides the sheet where it rises through it; this only softens the very edge.)
  diffuseColor = vec4(c, a * smoothstep(-0.02, 0.04, vDepth));
  totalEmissiveRadiance += c * mood.w * (0.8 + 0.4 * lWave);
}`;

const LAVA = /* glsl */ `
{
  float t = liquidClock * mood.z;
  vec2 p = vAt.xz;
  float n1 = texture2D(detailMap, p * 0.09 + vec2(t * 0.004, -t * 0.003)).g;
  float n2 = texture2D(detailMap, p * 0.27 + vec2(-t * 0.006, t * 0.005)).b;
  lWave = n1 * 0.6 + n2 * 0.4;
  float over = smoothstep(0.25, 1.0, vFall);
  // Plates of crust, drifting; where it falls they are torn into streaks.
  vec2 q = mix(p * 1.15 + vec2(t * 0.012, t * 0.008), vec2((p.x + p.y) * 1.6, vAt.y * 0.5 + t * 0.3), over);
  vec3 v = gCells(q + (vec2(n1, n2) - 0.5) * 0.9);
  // The cracks open and close as it breathes; it runs hotter out in the middle than along the bank.
  float breath = 0.5 + 0.5 * sin(t * 0.6 + v.z * 6.28);
  float gap = 1.0 - smoothstep(0.0, 0.035 + 0.05 * breath + over * 0.3, v.y);
  float body = smoothstep(0.02, 0.5, vDepth) * (0.35 + 0.65 * n1);
  float heat = clamp(gap + body * smoothstep(0.55, 0.8, n2 * 0.5 + n1 * 0.5) * 0.5 + over * 0.3, 0.0, 1.0);
  vec3 crust = deep * (0.6 + 0.8 * v.z);
  // (Where it is only just showing it burns redder than where it lies open.)
  vec3 fire = mix(shallow * vec3(0.9, 0.2, 0.05), shallow, heat * heat);
  diffuseColor = vec4(mix(crust, fire * 0.5, heat), 1.0);
  totalEmissiveRadiance += fire * heat * (1.25 + 0.4 * breath);
  lWave = 0.5 - v.x * 0.5 * (1.0 - gap); // the plates stand a little proud of the cracks
}`;

const RELIEF = (much: number) => /* glsl */ `
{
  float dent = (lWave - 0.5) * ${much.toFixed(3)};
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  normal = normalize(abs(det) * normal - sign(det) * (dFdx(dent) * r1 + dFdy(dent) * r2));
}`;

/**
 * The material a liquid is drawn with, from what its definition says of its look: one for each liquid,
 * whatever the size of the table. Two liquids of the same kind share a program and differ only in what they hand it.
 */
export function liquidMaterial(def: LiquidDef): THREE.MeshStandardMaterial {
  const l = def.look, lava = l.kind === 'lava';
  const mat = new THREE.MeshStandardMaterial(lava ? { roughness: l.rough, metalness: 0 } : { roughness: l.rough, metalness: 0, transparent: true, depthWrite: false });
  const shallow = { value: new THREE.Color(l.shallow) }, deep = { value: new THREE.Color(l.deep) };
  const mood = { value: new THREE.Vector4(l.clear, l.foam, l.speed, l.shine ?? 0) };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { detailMap: { value: detailMap() }, liquidClock: CLOCK, waders: WADERS, shallow, deep, mood });
    const must = (src: string, find: string, put: string): string => {
      if (!src.includes(find)) throw new Error(`liquid shader: nothing to hang on to at "${find}"`);
      return src.replace(find, put);
    };
    shader.vertexShader = must(must(shader.vertexShader, '#include <common>', `#include <common>\n${VERT_HEAD}`), '#include <begin_vertex>', `#include <begin_vertex>\n${VERT(lava ? 0.006 : 0.012)}`);
    let f = must(shader.fragmentShader, 'void main() {', `${FRAG_HEAD}\nvoid main() {`);
    f = must(f, '#include <color_fragment>', `#include <color_fragment>\n${lava ? LAVA : WATER}`);
    f = must(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${RELIEF(lava ? 0.1 : 0.028)}`);
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `liquid-${l.kind}`;
  return mat;
}
