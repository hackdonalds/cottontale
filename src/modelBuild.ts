// Reading a `model` piece's file and standing it on the table (see model.ts). Fetched with the
// first model that is actually drawn.
//
// The file came through the table, so anybody may have written it: before the glTF loader
// sees it, it is checked against the narrow shape our own importer writes (glb.ts) — one mesh,
// inside the triangle budget, at most one picture of a size we would make, everything inside
// the file. And the loader is given a manager that goes nowhere: a model never makes this
// device fetch anything.
//
// What comes out is ONE geometry and ONE material for the piece, shared by every copy on the
// table. A model without a texture uses the one material all such models share.
import * as THREE from 'three';
import { GLB_MIME, GlbReader, ModelError, inspect, splitGlb } from './glb';
import { BASE_LIFT, budgetOf, fitScale, type ModelFields } from './model';
import { MAX_CLIPS, parseAnim, type Anim } from './moves';
import type { Built, Entry, Group } from './packs';
import { MAX_JOINTS } from './rigIngest';
import { RigPlayer } from './rig';

/** A model as stored: its longest side one unit, standing on y = 0 around the origin. */
export interface Decoded {
  pos: Float32Array; nrm: Float32Array; col: Uint8Array; uv: Uint16Array | null; index: Uint16Array | Uint32Array;
  texture: THREE.Texture | null; rough: number; tris: number;
  /** A figure that moves: its scene (to be copied for each figure, bones and all) and its clips. Then the arrays above are empty. */
  rig?: { scene: THREE.Object3D; clips: THREE.AnimationClip[]; mesh: THREE.SkinnedMesh; box: THREE.Box3 };
}

/** The material of every imported model that has no texture: colours in the vertices, as the built-in pieces have. */
export const PLAIN = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
const OURS = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp']);

/** Is this a file our importer could have written, for this budget (a figure that moves: `rigged`)? Throws if not. */
export function checkStored(bytes: Uint8Array, set: boolean, rigged = false): void {
  const budget = budgetOf(set, rigged), { json, bin } = splitGlb(bytes), seen = inspect(json, budget.tris), no = () => { throw new ModelError('not a model this table takes'); };
  if (bytes.length > budget.bytes) no();
  if (seen.instances.length !== 1 || seen.parts !== 1 || seen.skipped || (seen.animated && !rigged)) no();
  if (Array.isArray(json.cameras) && json.cameras.length) no();
  if (rigged) checkRig(json, seen.instances[0].node);
  else for (const k of ['animations', 'skins']) if (Array.isArray(json[k]) && json[k].length) no();
  for (const ext of [...(Array.isArray(json.extensionsUsed) ? json.extensionsUsed : []), ...(Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [])]) if (!OURS.has(ext)) no();
  const prim = json.meshes[seen.instances[0].mesh].primitives.find((p: { mode?: number }) => (p.mode ?? 4) === 4);
  const points = json.accessors[prim.attributes.POSITION]?.count;
  if (!(points > 0 && points <= budget.tris * 3)) no();
  const images = Array.isArray(json.images) ? json.images : [];
  if (images.length > 1 || (Array.isArray(json.textures) && json.textures.length > 1) || (Array.isArray(json.materials) && json.materials.length > 1)) no();
  if (images.length) {
    const im = new GlbReader(json, bin).image(0);
    if (!im || Math.max(im.w, im.h) > budget.atlas) no();
  }
}

/** The skeleton and clips of a moving figure: one skin of at most MAX_JOINTS, at most MAX_CLIPS clips that move only joints. */
function checkRig(json: Record<string, any>, meshNode: number): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  const no = () => { throw new ModelError('not a model this table takes'); }, nodes: unknown[] = Array.isArray(json.nodes) ? json.nodes : [];
  const skins = Array.isArray(json.skins) ? json.skins : [], anims = Array.isArray(json.animations) ? json.animations : [];
  if (skins.length !== 1 || anims.length > MAX_CLIPS || nodes.length > 1 + MAX_JOINTS * 2) no();
  const joints: unknown[] = Array.isArray(skins[0]?.joints) ? skins[0].joints : [];
  if (!joints.length || joints.length > MAX_JOINTS || (json.nodes[meshNode] as { skin?: unknown }).skin !== 0) no();
  const valid = new Set<number>();
  for (const j of joints) { if (typeof j !== 'number' || !Number.isInteger(j) || j <= 0 || j >= nodes.length || valid.has(j)) no(); valid.add(j as number); }
  for (const a of anims) {
    const samplers: unknown[] = Array.isArray(a?.samplers) ? a.samplers : [];
    for (const c of Array.isArray(a?.channels) ? a.channels : []) {
      if (!valid.has(c?.target?.node) || !['translation', 'rotation', 'scale'].includes(c?.target?.path) || !(typeof c.sampler === 'number' && c.sampler >= 0 && c.sampler < samplers.length)) no();
    }
  }
}

let loader: Promise<{ parse(data: ArrayBuffer): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> }> | undefined;
function gltf(): NonNullable<typeof loader> {
  // The same loader and decoder the kit's packs come through (kit.ts), with a manager that follows nothing but what is in the file.
  return (loader ??= Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]).then(([{ GLTFLoader }, { MeshoptDecoder }]) => {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'));
    const l = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    return { parse: (data: ArrayBuffer) => l.parseAsync(data, '') };
  }));
}

/** Unpack a stored model (after checking it). */
export async function decodeModel(bytes: Uint8Array, set: boolean, rigged = false): Promise<Decoded> {
  checkStored(bytes, set, rigged);
  const { scene, animations } = await (await gltf()).parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  scene.updateMatrixWorld(true);
  if (rigged) return decodeRig(scene, animations, set);
  let mesh: THREE.Mesh | undefined;
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) mesh ??= o as THREE.Mesh; });
  const g = mesh?.geometry, P = g?.getAttribute('position'), I = g?.index;
  if (!mesh || !g || !P || !I || I.count / 3 > budgetOf(set).tris) throw new ModelError('not a model this table takes');
  const n = P.count, N = g.getAttribute('normal'), C = g.getAttribute('color'), U = g.getAttribute('uv'), v = new THREE.Vector3();
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Uint8Array(n * 3).fill(255);
  const mat = mesh.material as THREE.MeshStandardMaterial, texture = mat.map ?? null, uv = U && texture ? new Uint16Array(n * 2) : null;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3);
    if (N) v.fromBufferAttribute(N, i).normalize().toArray(nrm, i * 3); else nrm[i * 3 + 1] = 1;
    if (C) for (let c = 0; c < 3; c++) col[i * 3 + c] = Math.round(Math.min(1, Math.max(0, C.getComponent(i, c))) * 255);
    if (uv) { uv[i * 2] = Math.round(Math.min(1, Math.max(0, U.getX(i))) * 65535); uv[i * 2 + 1] = Math.round(Math.min(1, Math.max(0, U.getY(i))) * 65535); }
  }
  const index = n <= 65535 ? Uint16Array.from(I.array) : Uint32Array.from(I.array);
  for (let i = 0; i < index.length; i++) if (index[i] >= n) throw new ModelError('not a model this table takes');
  if (texture) texture.anisotropy = 4;
  const rough = Math.min(1, Math.max(0.3, mat.roughness ?? 0.82));
  g.dispose();
  mat.dispose();
  return { pos, nrm, col, uv, index, texture, rough, tris: index.length / 3 };
}

function decodeRig(scene: THREE.Object3D, clips: THREE.AnimationClip[], set: boolean): Decoded {
  let mesh: THREE.SkinnedMesh | undefined;
  scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh ??= o as THREE.SkinnedMesh; });
  const g = mesh?.geometry, I = g?.index;
  if (!mesh || !g || !I || I.count / 3 > budgetOf(set, true).tris) throw new ModelError('not a model this table takes');
  const mat = mesh.material as THREE.MeshStandardMaterial, texture = mat.map ?? null;
  if (texture) texture.anisotropy = 4;
  const rough = Math.min(1, Math.max(0.3, mat.roughness ?? 0.82));
  // Every copy is drawn with the material models share (or this one's own, for a picture), never the loader's.
  mesh.material = texture ? new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, roughness: rough }) : PLAIN;
  mat.dispose();
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false; // its limbs reach past the box it was stored in
  mesh.skeleton.update();
  mesh.computeBoundingBox();
  const box = mesh.boundingBox!.clone();
  const none = new Float32Array(0);
  return { pos: none, nrm: none, col: new Uint8Array(0), uv: null, index: new Uint16Array(0), texture, rough, tris: I.count / 3, rig: { scene, clips: clips.filter((c) => c.duration >= 0), mesh, box } };
}

/** How a moving figure's copy is stood up, turned and sized, as `shape` does for a still one. */
export function placeRig(d: NonNullable<Decoded['rig']>, f: { h: number; cells: number; yaw?: number; up?: boolean }, group: Group): { matrix: THREE.Matrix4; height: number; size: [number, number, number] } {
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(f.up ? -Math.PI / 2 : 0, ((f.yaw ?? 0) & 3) * (Math.PI / 2), 0, 'YXZ'));
  const box = d.box.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(turn)), size = box.getSize(new THREE.Vector3());
  const s = fitScale([size.x, size.y, size.z], f.h, f.cells), lift = group === 'minis' ? BASE_LIFT : 0, even = group === 'props' && f.cells % 2 === 0 ? 0.5 : 0;
  const at = new THREE.Vector3(even - ((box.min.x + box.max.x) / 2) * s, lift - box.min.y * s, even - ((box.min.z + box.max.z) / 2) * s);
  return { matrix: new THREE.Matrix4().compose(at, turn, new THREE.Vector3(s, s, s)), height: size.y * s + lift, size: [size.x * s, size.y * s, size.z * s] };
}

/** One copy of a moving figure: its own bones, the model's geometry and material, and the player of its clips. */
export function copyRig(d: NonNullable<Decoded['rig']>, place: THREE.Matrix4, anim: Anim, source: unknown): RigPlayer {
  const copy = cloneSkinned(d.scene), root = new THREE.Group();
  place.decompose(root.position, root.quaternion, root.scale);
  root.add(copy);
  const player = new RigPlayer(root, d.clips, anim, source);
  root.userData.rig = player;
  return player;
}

/** A copy of a skinned scene sharing geometry and material, with bones of its own (SkeletonUtils.clone, without the rest of it). */
function cloneSkinned(source: THREE.Object3D): THREE.Object3D {
  const map = new Map<THREE.Object3D, THREE.Object3D>(), copy = source.clone();
  const walk = (a: THREE.Object3D, b: THREE.Object3D) => { map.set(a, b); a.children.forEach((c, i) => walk(c, b.children[i])); };
  walk(source, copy);
  source.traverse((o) => {
    const s = o as THREE.SkinnedMesh;
    if (!s.isSkinnedMesh) return;
    const c = map.get(s) as THREE.SkinnedMesh;
    c.skeleton = s.skeleton.clone();
    c.bindMatrix.copy(s.bindMatrix);
    c.skeleton.bones = s.skeleton.bones.map((b) => map.get(b) as THREE.Bone);
    c.bind(c.skeleton, c.bindMatrix);
  });
  return copy;
}

/**
 * The geometry of a piece: the model stood up and turned as its entry says, scaled to its
 * height (or to fit its cells), centred, on the ground. `lift` raises it (a figure stands on
 * its base); a thing an even number of cells wide has its middle on a grid line.
 */
export function shape(d: Decoded, f: { h: number; cells: number; yaw?: number; up?: boolean }, group: Group): { geometry: THREE.BufferGeometry; height: number; size: [number, number, number] } {
  const n = d.pos.length / 3, pos = new Float32Array(n * 3), nrm = new Int8Array(n * 3), yaw = (f.yaw ?? 0) & 3;
  const turn = (a: Float32Array, i: number): [number, number, number] => {
    let x = a[i], y = a[i + 1], z = a[i + 2];
    if (f.up) [y, z] = [z, -y];
    for (let k = 0; k < yaw; k++) [x, z] = [z, -x];
    return [x, y, z];
  };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n * 3; i += 3) {
    const p = turn(d.pos, i), q = turn(d.nrm, i);
    for (let c = 0; c < 3; c++) { pos[i + c] = p[c]; nrm[i + c] = Math.round(Math.max(-1, Math.min(1, q[c])) * 127); if (p[c] < lo[c]) lo[c] = p[c]; if (p[c] > hi[c]) hi[c] = p[c]; }
  }
  const size: [number, number, number] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], s = fitScale(size, f.h, f.cells);
  const even = group === 'props' && f.cells % 2 === 0 ? 0.5 : 0, lift = group === 'minis' ? BASE_LIFT : 0;
  const off = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], add = [even, lift, even];
  for (let i = 0; i < n * 3; i++) pos[i] = (pos[i] - off[i % 3]) * s + add[i % 3];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(d.col, 3, true));
  if (d.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2, true));
  geometry.setIndex(new THREE.BufferAttribute(d.index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, height: size[1] * s + lift, size: [size[0] * s, size[1] * s, size[2] * s] };
}

/** The material a decoded model is drawn with: its own if it has a texture, else the one all plain models share. */
export function materialOf(d: Decoded): THREE.MeshStandardMaterial {
  return d.texture ? new THREE.MeshStandardMaterial({ map: d.texture, vertexColors: true, roughness: d.rough }) : PLAIN;
}

export async function buildModel(entry: Entry, bytes: Uint8Array, group: Group): Promise<Built> {
  if (entry.ref.m !== GLB_MIME) throw new ModelError('not a model');
  const f = entry as unknown as ModelFields, anim = group === 'minis' ? parseAnim(f.anim) : null, d = await decodeModel(bytes, f.set === true, !!anim);
  if (d.rig && anim) {
    const rig = d.rig, place = placeRig(rig, f, group), source = {};
    return {
      mini: { name: entry.name, icon: entry.icon ?? '🗿', height: place.height, anim, rig: () => copyRig(rig, place.matrix, anim, source).root },
      dispose() {
        rig.mesh.geometry.dispose();
        if (rig.mesh.material !== PLAIN) (rig.mesh.material as THREE.Material).dispose();
        d.texture?.dispose();
        (d.texture?.image as ImageBitmap | undefined)?.close?.();
      },
    };
  }
  const { geometry, height } = shape(d, f, group), material = materialOf(d);
  geometry.userData.model = { tris: d.tris, textured: !!d.texture };
  const def = { name: entry.name, icon: entry.icon ?? '🗿', mesh: { geometry, material } };
  return {
    ...(group === 'minis' ? { mini: { ...def, height } } : { prop: def }),
    dispose() {
      geometry.dispose();
      if (material !== PLAIN) material.dispose();
      d.texture?.dispose();
      (d.texture?.image as ImageBitmap | undefined)?.close?.();
    },
  };
}
