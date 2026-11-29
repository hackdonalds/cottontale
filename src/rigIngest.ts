// The moving parts of a figure's model, for the importer (ingest.ts): its skeleton, how each
// vertex hangs from it, and its clips, made small. Pure, runs in the import worker and under node.
//
// A model may move by a skin (vertices weighted to joints) or by animating the nodes its meshes
// hang from (a windmill's sails). Both come out the same way: every moving node is a joint, and
// every vertex hangs from at most four of them. The pose the model is stored in is the pose it
// stands in when nothing plays (its rest pose), so a stored vertex is where it is drawn at rest.
//
// The clips are sampled at CLIP_FPS and cut at CLIP_SECONDS; channels that never change are kept
// as one key or dropped. A clip that carries the figure away (root motion) is made to play on
// the spot: the table moves figures, a clip only moves their limbs.
import { invert, mul, identity, type GlbReader, type Inspect, type Json, type Mat4 } from './glb';
import { CLIP_FPS, CLIP_SECONDS, MAX_CLIPS } from './moves';

export const MAX_JOINTS = 128;
type Path = 'translation' | 'rotation' | 'scale';
const PATHS: Path[] = ['translation', 'rotation', 'scale'];
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const isInt = (v: unknown, n: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n;
const nums = (v: unknown, n: number): number[] | null => (Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : null);

export interface RigPlan {
  /** The model's node for each joint, parents before children. */
  joints: number[];
  /** Each joint's parent joint (-1: a root). */
  parent: Int16Array;
  /** Where each joint stands at rest. */
  world: Mat4[];
  /** For a root joint, where the node above it stands (identity if none). */
  above: Mat4[];
  /** For each skin in use: its joints as ours, and what each does to a vertex at rest (joint × inverse bind). */
  skins: Map<number, { map: Int16Array; mats: Mat4[] }>;
  /** The joint a mesh that is not skinned hangs from: its own node or the nearest moving one above it. */
  rigid(node: number): number;
}

/** The skeleton of a model, or the reason (in words) it cannot have one here. */
export function planRig(json: Json, seen: Inspect, r: GlbReader): RigPlan | string {
  const nodes = list(json.nodes), up = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of list(n?.children) as unknown[]) if (isInt(c, nodes.length)) up[c] = i; });
  const skins = list(json.skins), J = new Set<number>();
  const used = new Set(seen.instances.map((i) => i.skin).filter((s): s is number => s !== undefined));
  for (const s of used) for (const j of list(skins[s]?.joints) as unknown[]) if (isInt(j, nodes.length)) J.add(j);
  for (const a of list(json.animations)) for (const c of list(a?.channels)) {
    const n = c?.target?.node;
    if (isInt(n, nodes.length) && PATHS.includes(c.target.path)) J.add(n);
  }
  if (!J.size) return 'It had animations, but nothing in them moves it: it stands as it was modelled.';
  // The nodes between two joints move with them: they are joints too.
  for (const j of [...J]) {
    const path: number[] = [];
    for (let p = up[j], steps = 0; p >= 0 && steps < 80; p = up[p], steps++) {
      if (J.has(p)) { for (const q of path) J.add(q); break; }
      path.push(p);
    }
  }
  if (J.size > MAX_JOINTS) return `Its skeleton has ${J.size} bones and a figure may have ${MAX_JOINTS}: it stands as it was modelled.`;
  const depth = (n: number) => { let d = 0; for (let p = up[n]; p >= 0 && d < 80; p = up[p]) d++; return d; };
  const joints = [...J].sort((a, b) => depth(a) - depth(b) || a - b), at = new Map(joints.map((n, i) => [n, i]));
  const world: Mat4[] = [], above: Mat4[] = [], parent = new Int16Array(joints.length);
  for (const [i, n] of joints.entries()) {
    const w = seen.worlds.get(n);
    if (!w) return 'Its skeleton is not part of the scene it shows: it stands as it was modelled.';
    world.push(w);
    let p = up[n];
    while (p >= 0 && !at.has(p)) p = up[p];
    parent[i] = p >= 0 ? at.get(p)! : -1;
    above.push(parent[i] < 0 && up[n] >= 0 ? seen.worlds.get(up[n]) ?? identity() : identity());
  }
  const out = new Map<number, { map: Int16Array; mats: Mat4[] }>();
  for (const s of used) {
    const skin = skins[s], sj = (list(skin?.joints) as unknown[]).map((j) => (isInt(j, nodes.length) ? j : -1));
    const ibm = skin?.inverseBindMatrices !== undefined ? r.floats(skin.inverseBindMatrices, 16) : null;
    if (ibm && ibm.count < sj.length) continue;
    const map = Int16Array.from(sj, (j) => (j >= 0 ? at.get(j) ?? -1 : -1));
    const mats = sj.map((j, k) => (j >= 0 ? mul(seen.worlds.get(j) ?? identity(), ibm ? ibm.data.subarray(k * 16, k * 16 + 16) : identity()) : identity()));
    out.set(s, { map, mats });
  }
  const rigid = (node: number) => { for (let p = node, d = 0; p >= 0 && d < 80; p = up[p], d++) if (at.has(p)) return at.get(p)!; return 0; };
  return { joints, parent, world, above, skins: out, rigid };
}

/**
 * Where a skinned part's vertices are at rest, and which (at most four) joints each hangs from:
 * `jw` gets four joint indices then four weights out of 255 for each vertex.
 */
export function skinRest(pos: Float32Array, nrm: Float32Array, J: Float32Array, W: Float32Array, sk: { map: Int16Array; mats: Mat4[] }, jw: Uint8Array): [Float32Array, Float32Array] {
  const n = pos.length / 3, p2 = new Float32Array(pos.length), n2 = new Float32Array(nrm.length), m = new Float64Array(16);
  for (let i = 0; i < n; i++) {
    const js: number[] = [], ws: number[] = [];
    let sum = 0;
    for (let k = 0; k < 4; k++) { const local = J[i * 4 + k], w = W[i * 4 + k]; if (w > 0 && Number.isInteger(local) && local >= 0 && local < sk.map.length && sk.map[local] >= 0) sum += w; }
    m.fill(0);
    for (let k = 0; k < 4 && sum > 0; k++) {
      const local = J[i * 4 + k], w = W[i * 4 + k];
      if (!(w > 0) || !Number.isInteger(local) || local < 0 || local >= sk.map.length || sk.map[local] < 0) continue;
      const mat = sk.mats[local], j = sk.map[local], had = js.indexOf(j);
      for (let e = 0; e < 16; e++) m[e] += mat[e] * (w / sum);
      if (had >= 0) ws[had] += w; else { js.push(j); ws.push(w); }
    }
    if (!(sum > 0)) { m.set(identity()); js.push(0); ws.push(1); sum = 1; }
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    p2[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; p2[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; p2[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const a = nrm[i * 3], b = nrm[i * 3 + 1], c = nrm[i * 3 + 2];
    let nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c;
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-20 && Number.isFinite(l)) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
    n2[i * 3] = nx; n2[i * 3 + 1] = ny; n2[i * 3 + 2] = nz;
    // Four weights out of 255 that add up to 255 exactly.
    const q = ws.map((w) => Math.round((w / sum) * 255));
    const fix = 255 - q.reduce((a, b) => a + b, 0);
    q[q.indexOf(Math.max(...q))] += fix;
    for (let k = 0; k < 4; k++) { jw[i * 8 + k] = js[k] ?? 0; jw[i * 8 + 4 + k] = k < q.length ? Math.max(0, q[k]) : 0; }
  }
  return [p2, n2];
}

/** One vertex hangs wholly from one joint. */
export function rigidJw(n: number, joint: number): Uint8Array {
  const jw = new Uint8Array(n * 8);
  for (let i = 0; i < n; i++) { jw[i * 8] = joint; jw[i * 8 + 4] = 255; }
  return jw;
}

export interface ClipOut {
  name: string; dur: number;
  /** The keys' times (seconds from 0), shared by the clip's channels that change. */
  times: Float32Array;
  channels: { joint: number; path: Path; values: Float32Array; /** A single key: it holds one value throughout. */ one: boolean }[];
}

/** The value a sampler gives at time t (linear between keys; a cubic spline's own values, joined linearly). */
function sampler(times: Float32Array, out: Float32Array, c: number, how: string, rotation: boolean): (t: number, to: Float32Array) => void {
  const n = times.length, cubic = how === 'CUBICSPLINE', step = how === 'STEP';
  const value = (i: number, e: number) => out[(cubic ? i * 3 + 1 : i) * c + e];
  return (t, to) => {
    let lo = 0, hi = n - 1;
    if (t <= times[0]) hi = 0;
    else if (t >= times[n - 1]) lo = hi = n - 1;
    else { while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; } }
    const span = times[hi] - times[lo], u = step || hi === lo || !(span > 0) ? 0 : (t - times[lo]) / span;
    let flip = 1;
    if (rotation && u > 0) { let dot = 0; for (let e = 0; e < c; e++) dot += value(lo, e) * value(hi, e); if (dot < 0) flip = -1; }
    for (let e = 0; e < c; e++) to[e] = value(lo, e) * (1 - u) + value(hi, e) * flip * u;
    if (rotation) { const l = Math.hypot(to[0], to[1], to[2], to[3]) || 1; for (let e = 0; e < 4; e++) to[e] /= l; }
  };
}

/**
 * The model's clips, ready to write: sampled, trimmed, still channels folded, root motion taken
 * out. `longest` is the model's longest side at rest (what "carried away" is measured against).
 * At most MAX_CLIPS; what was given up is said in `notes`.
 */
export function planClips(json: Json, r: GlbReader, plan: RigPlan, longest: number, notes: string[]): ClipOut[] {
  const nodes = list(json.nodes), at = new Map(plan.joints.map((n, i) => [n, i])), anims = list(json.animations);
  const out: ClipOut[] = [];
  let cut = 0, inPlace = 0, broken = 0;
  for (const [ai, a] of anims.entries()) {
    if (out.length >= MAX_CLIPS) { notes.push(`It had ${anims.length} animations: the first ${MAX_CLIPS} are kept.`); break; }
    const samplers = list(a?.samplers), raw: { joint: number; path: Path; at: (t: number, to: Float32Array) => void; c: number }[] = [];
    let start = Infinity, end = -Infinity;
    try {
      for (const ch of list(a?.channels)) {
        const joint = at.get(ch?.target?.node), path = ch?.target?.path as Path, s = samplers[ch?.sampler];
        if (joint === undefined || !PATHS.includes(path) || !s || nums(nodes[plan.joints[joint]]?.matrix, 16)) continue;
        const input = r.floats(s.input, 1), c = path === 'rotation' ? 4 : 3, output = r.floats(s.output, c);
        const how = s.interpolation === 'STEP' || s.interpolation === 'CUBICSPLINE' ? s.interpolation : 'LINEAR';
        if (!input.count || output.count < input.count * (how === 'CUBICSPLINE' ? 3 : 1)) continue;
        if (![...input.data].every(Number.isFinite) || ![...output.data].every(Number.isFinite)) continue;
        start = Math.min(start, input.data[0]); end = Math.max(end, input.data[input.count - 1]);
        raw.push({ joint, path, at: sampler(input.data, output.data, c, how, path === 'rotation'), c });
      }
    } catch { broken++; continue; }
    if (!raw.length) continue;
    if (end - start > CLIP_SECONDS) { end = start + CLIP_SECONDS; cut++; }
    const dur = Math.max(0, end - start), frames = dur > 0 ? Math.ceil(dur * CLIP_FPS - 1e-6) + 1 : 1;
    const times = new Float32Array(frames);
    for (let f = 0; f < frames; f++) times[f] = Math.min(dur, f / CLIP_FPS);
    const clip: ClipOut = { name: typeof a?.name === 'string' && a.name.trim() ? a.name.slice(0, 64) : `Animation ${ai + 1}`, dur, times, channels: [] };
    for (const ch of raw) {
      const values = new Float32Array(frames * ch.c), tmp = new Float32Array(ch.c);
      for (let f = 0; f < frames; f++) { ch.at(start + times[f], tmp); values.set(tmp, f * ch.c); }
      // Taken off its spot: whatever a root carries the figure across the ground is undone, evenly over the clip.
      if (ch.path === 'translation' && frames > 1 && (plan.parent[ch.joint] < 0 || plan.parent[plan.parent[ch.joint]] < 0)) {
        const L = plan.parent[ch.joint] < 0 ? plan.above[ch.joint] : plan.world[plan.parent[ch.joint]];
        const dl = [0, 1, 2].map((e) => values[(frames - 1) * 3 + e] - values[e]);
        const dx = L[0] * dl[0] + L[4] * dl[1] + L[8] * dl[2], dz = L[2] * dl[0] + L[6] * dl[1] + L[10] * dl[2];
        if (Math.hypot(dx, dz) > longest * 0.15) {
          const inv = invert([L[0], L[1], L[2], 0, L[4], L[5], L[6], 0, L[8], L[9], L[10], 0, 0, 0, 0, 1]);
          if (inv) {
            const cx = inv[0] * dx + inv[8] * dz, cy = inv[1] * dx + inv[9] * dz, cz = inv[2] * dx + inv[10] * dz;
            for (let f = 0; f < frames; f++) { const u = dur > 0 ? times[f] / dur : 0; values[f * 3] -= cx * u; values[f * 3 + 1] -= cy * u; values[f * 3 + 2] -= cz * u; }
            inPlace++;
          }
        }
      }
      // A channel that never changes is one key; one that never leaves the rest pose is not kept at all.
      let still = true;
      for (let f = 1; f < frames && still; f++) for (let e = 0; e < ch.c; e++) if (Math.abs(values[f * ch.c + e] - values[e]) > 1e-4) { still = false; break; }
      if (still) {
        const node = nodes[plan.joints[ch.joint]] ?? {}, rest = nums(node[ch.path], ch.c) ?? (ch.path === 'rotation' ? [0, 0, 0, 1] : ch.path === 'scale' ? [1, 1, 1] : [0, 0, 0]);
        let same = true;
        for (let e = 0; e < ch.c; e++) if (Math.abs(values[e] - rest[e] * (ch.path === 'rotation' && rest[3] * values[3] < 0 ? -1 : 1)) > 1e-4) same = false;
        if (same) continue;
        clip.channels.push({ joint: ch.joint, path: ch.path, values: values.slice(0, ch.c), one: true });
      } else clip.channels.push({ joint: ch.joint, path: ch.path, values, one: false });
    }
    if (!clip.channels.some((c) => !c.one)) clip.dur = 0;
    out.push(clip);
  }
  if (cut) notes.push(`${cut === 1 ? 'One animation was' : `${cut} animations were`} longer than ${CLIP_SECONDS} seconds: ${cut === 1 ? 'it is' : 'they are'} cut there.`);
  if (inPlace) notes.push(`${inPlace === 1 ? 'One animation' : `${inPlace} animations`} carried the figure along: now ${inPlace === 1 ? 'it plays' : 'they play'} on the spot (the table moves figures).`);
  if (broken) notes.push(`${broken === 1 ? 'One animation' : `${broken} animations`} could not be read and ${broken === 1 ? 'is' : 'are'} left out.`);
  return out;
}

/** The joints' nodes as written: node 0 is the mesh, then one frame above each root joint, then the joints. */
export function rigNodes(json: Json, plan: RigPlan, frame: Mat4): { nodes: Json[]; roots: number[]; jointNode: (j: number) => number; ibm: Float32Array } {
  const src = list(json.nodes), roots = plan.joints.map((_, j) => j).filter((j) => plan.parent[j] < 0);
  // Every node has a name of its own: a clip is bound to its bones by name, in each copy of the figure.
  const first = 1 + roots.length, nodes: Json[] = [{ name: 'body', mesh: 0, skin: 0 }];
  for (const [i, j] of roots.entries()) nodes.push({ name: `frame${i}`, matrix: Array.from(mul(frame, plan.above[j]), (v) => +v.toPrecision(9)), children: [first + j] });
  for (const [j, n] of plan.joints.entries()) {
    const node = src[n] ?? {}, own: Json = { name: `j${j}` }, m = nums(node.matrix, 16);
    if (m) own.matrix = m;
    else {
      const t = nums(node.translation, 3), r = nums(node.rotation, 4), s = nums(node.scale, 3);
      if (t) own.translation = t;
      if (r) own.rotation = r;
      if (s) own.scale = s;
    }
    const kids = plan.joints.map((_, k) => k).filter((k) => plan.parent[k] === j).map((k) => first + k);
    if (kids.length) own.children = kids;
    nodes.push(own);
  }
  // Each joint undoes where it stands, then where the mesh's stored points are from where it stood (`frame`, then the quantising offset).
  const ibm = new Float32Array(plan.joints.length * 16), shift = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.5, 0, -0.5, 1]);
  for (let j = 0; j < plan.joints.length; j++) ibm.set(mul(invert(mul(frame, plan.world[j])) ?? identity(), shift), j * 16);
  return { nodes, roots, jointNode: (j) => first + j, ibm };
}
