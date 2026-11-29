// Water, lava and whatever else lies in a hollow instead of standing as ground.
//
// A liquid is still blocks in the table (that is what the rules and the network see), but
// it is not drawn as blocks. The ground carries on underneath it as its bed (terrain.ts),
// and the liquid is one sheet lying at its level over every cell it fills: a little way in
// under the banks too, so the land itself draws the shoreline. How deep it is at each point
// goes with the sheet, and from that the shader (liquidlook.ts) has the shallows, the dark
// of deep water and the line of foam along the shore. Where a liquid stands at two levels
// side by side, the higher pours into the lower. Pure geometry from the columns it is given.
import * as THREE from 'three';

/**
 * `low`: how far below the top of its block the surface lies. `bed`: the ground it lies on where nobody
 * built one (a pool painted straight onto the table). `glow`: the light it sheds, if any (colour, strength).
 */
export interface LiquidDef { low: number; bed: string; glow?: [color: string, power: number] }
export const LIQUID: Record<string, LiquidDef> = {
  water: { low: 0.24, bed: 'mud' },
  lava: { low: 0.12, bed: 'basalt', glow: ['#ff7a2a', 10] },
};

/** A column whose top is liquid, as the sheet needs it: the level of its topmost block. */
export interface Pool { y: number; id: string }
export interface LiquidMesh {
  geometry: THREE.BufferGeometry;
  /** For each triangle: the liquid cell it belongs to. */
  cells: [x: number, y: number, z: number][];
  /** Where it sheds light from, if it does: a point here and there over its surface, not one a cell. */
  lights: [x: number, y: number, z: number][];
  /** Where on the table it lies, in patches of eight cells a side: enough to tell whether any of it is in view. */
  reach: THREE.Box3[];
}

const FINE = 20;
/** How far a sheet reaches in under the bank beside it, and how far out a fall stands from the lip it pours over (twentieths). */
const UNDER = 10, POUR = 6;
const ck = (x: number, z: number) => `${x},${z}`;

/**
 * @param id which liquid to draw
 * @param pools every column whose top is a liquid, keyed "x,z"
 * @param bed how high the ground stands at a point of cell (x, z), `iu`, `iv` twentieths in from its low corner; null where there is no ground
 * @param open is there nothing at all in this column (the edge of the table)?
 */
export function buildLiquid(
  id: string, pools: Map<string, Pool>,
  bed: (x: number, z: number, iu: number, iv: number) => number | null,
  open: (x: number, z: number) => boolean,
): LiquidMesh | null {
  const def = LIQUID[id];
  const pos: number[] = [], depth: number[] = [], fall: number[] = [], nor: number[] = [], index: number[] = [];
  const cells: LiquidMesh['cells'] = [], lights: LiquidMesh['lights'] = [];
  const patches = new Map<string, THREE.Box3>();
  const at = (x: number, z: number) => { const p = pools.get(ck(x, z)); return p && p.id === id ? p : null; };
  const vert = (x: number, y: number, z: number, d: number, f: number, nx = 0, ny = 1, nz = 0): number => {
    pos.push(x, y, z); depth.push(d); fall.push(f); nor.push(nx, ny, nz);
    return pos.length / 3 - 1;
  };
  /** A level patch of the sheet over part of cell (cx, cz), which may be the cell beside the pool: `n` squares each way. */
  const patch = (cell: LiquidMesh['cells'][number], s: number, cx: number, cz: number, u0: number, v0: number, u1: number, v1: number, nu: number, nv: number, flat?: number) => {
    const grid: number[][] = [];
    for (let a = 0; a <= nu; a++) {
      grid.push([]);
      for (let b = 0; b <= nv; b++) {
        const iu = u0 + ((u1 - u0) * a) / nu, iv = v0 + ((v1 - v0) * b) / nv;
        const h = flat ?? bed(cx, cz, iu, iv);
        grid[a].push(vert(cx + iu / FINE, s, cz + iv / FINE, h === null ? 1 : s - h, 0));
      }
    }
    for (let a = 0; a < nu; a++) for (let b = 0; b < nv; b++) {
      index.push(grid[a][b], grid[a][b + 1], grid[a + 1][b + 1], grid[a][b], grid[a + 1][b + 1], grid[a + 1][b]);
      cells.push(cell, cell);
    }
  };
  /** An upright sheet along one edge of a cell, from `top` down to `foot`, facing out (dx, dz), `out` twentieths beyond the edge. */
  const sheet = (cell: LiquidMesh['cells'][number], x: number, z: number, dx: number, dz: number, top: number, foot: number, out: number, falls: boolean) => {
    // The edge's two ends, walked so the face looks outward.
    const [u0, v0, u1, v1] = dx < 0 ? [0, 0, 0, FINE] : dx > 0 ? [FINE, FINE, FINE, 0] : dz > 0 ? [0, FINE, FINE, FINE] : [FINE, 0, 0, 0];
    const ax = x + (u0 + dx * out) / FINE, az = z + (v0 + dz * out) / FINE, bx = x + (u1 + dx * out) / FINE, bz = z + (v1 + dz * out) / FINE;
    const f = falls ? 1 : 0, d = falls ? 1 : top - foot;
    if (out) { // the lip: the sheet runs on past the edge before it drops
      const a = vert(x + u0 / FINE, top, z + v0 / FINE, 1, f * 0.5), b = vert(x + u1 / FINE, top, z + v1 / FINE, 1, f * 0.5), c = vert(ax, top, az, 1, f), e = vert(bx, top, bz, 1, f);
      index.push(a, c, b, b, c, e);
      cells.push(cell, cell);
    }
    const a = vert(ax, top, az, d, f, dx, 0, dz), b = vert(bx, top, bz, d, f, dx, 0, dz), c = vert(ax, foot, az, falls ? 0 : d, f, dx, 0, dz), e = vert(bx, foot, bz, falls ? 0 : d, f, dx, 0, dz);
    index.push(a, c, b, b, c, e);
    cells.push(cell, cell);
  };

  for (const [key, pool] of pools) {
    if (pool.id !== id) continue;
    const [x, z] = key.split(',').map(Number), s = pool.y + 1 - def.low, cell: LiquidMesh['cells'][number] = [x, pool.y, z];
    // Out in the middle of a pool with a level bed there is nothing to work out: one square does.
    const here = bed(x, z, 10, 10);
    let plain = here !== null;
    for (let dx = -1; dx <= 1 && plain; dx++) for (let dz = -1; dz <= 1; dz++) {
      const n = at(x + dx, z + dz);
      if (!n || n.y !== pool.y || bed(x + dx, z + dz, 10, 10) !== here) { plain = false; break; }
    }
    if (plain) patch(cell, s, x, z, 0, 0, FINE, FINE, 1, 1, here!);
    else patch(cell, s, x, z, 0, 0, FINE, FINE, 4, 4);
    const pk = `${x >> 3},${z >> 3}`;
    let box = patches.get(pk);
    if (!box) patches.set(pk, box = new THREE.Box3());
    box.expandByPoint(new THREE.Vector3(x, s - 0.1, z)).expandByPoint(new THREE.Vector3(x + 1, s + 0.1, z + 1));
    if (def.glow && ((x % 3) + 3) % 3 === 1 && ((z % 3) + 3) % 3 === 1) lights.push([x + 0.5, s, z + 0.5]);

    const sides: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dx, dz] of sides) {
      const n = at(x + dx, z + dz);
      if (n && n.y === pool.y) continue;
      if (n && n.y > pool.y) continue; // it pours into this one: its business
      if (n) { sheet(cell, x, z, dx, dz, s, n.y + 1 - def.low, POUR, true); continue; }
      if (bed(x + dx, z + dz, 10, 10) === null) {
        // Not ground: the edge of the table, or something built. Where the liquid would show from the side, close it.
        if (open(x + dx, z + dz)) sheet(cell, x, z, dx, dz, s, bed(x, z, 10, 10) ?? pool.y, 0, false);
        continue;
      }
      // A bank: lie in under it, half a cell deep.
      if (dx) patch(cell, s, x + dx, z, dx < 0 ? FINE - UNDER : 0, 0, dx < 0 ? FINE : UNDER, FINE, 2, 4);
      else patch(cell, s, x, z + dz, 0, dz < 0 ? FINE - UNDER : 0, FINE, dz < 0 ? FINE : UNDER, 4, 2);
    }
    // And in under the corner of a bank that touches this cell only there (if no pool beside it has that corner covered).
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      if (at(x + dx, z + dz) || at(x + dx, z) || at(x, z + dz) || bed(x + dx, z + dz, 10, 10) === null) continue;
      patch(cell, s, x + dx, z + dz, dx < 0 ? FINE - UNDER : 0, dz < 0 ? FINE - UNDER : 0, dx < 0 ? FINE : UNDER, dz < 0 ? FINE : UNDER, 2, 2);
    }
  }
  if (!cells.length) return null;
  if (def.glow && !lights.length) lights.push([pos[0], pos[1], pos[2]]); // a small pool still glows
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
  geometry.setAttribute('fall', new THREE.Float32BufferAttribute(fall, 1));
  geometry.setIndex(index);
  return { geometry, cells, lights, reach: [...patches.values()] };
}
