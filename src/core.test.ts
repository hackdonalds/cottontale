import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BLOCKS, BLOCK_SHELVES, MINIS, MINI_SHELVES, PROPS, PROP_SHELVES, makeMini, makeProp } from './catalog';
import { kindOf, known as has, namespaceOf, onRegistry, pieceId, registerPack, registered, unregisterPack } from './registry';
import { decode, kindsFor, reading, results, rollValues, shape, simulate, type Kind } from './dice';
import { deriveRoom, pack, seal, unpack, unseal } from './net';
import { canControl, columnTop, dressing, edgeBetween, ek, grow, levelTo, poolBed, resurface, sculpt, standsOn, eyesOf, canBuild, fullPowers, measure, miniShown, nextTurn, roomEdges, sees, turnOrder, type MiniVal } from './rules';
import { GROUND_IDS, buildTerrain, type Column } from './terrain';
import { LIQUID, buildLiquid } from './liquid';
import { GRAINS, GROUND, MAX_THEME_LANDS, parseGround, parseLands, parseLiquid, registerLands, tagsOf } from './lands';
import { MAX_GROUNDS } from './groundlook';
import { MAX_ROOM_KINDS, PRESETS, THEMES, addPresets, generate as build, loadPresets, parsePreset, roomName, type GenOpts, type GenRoom, type KnownPiece, type Preset, type Theme } from './gen';
import { EDGES, edgeBetween as between, nextLight } from './rules';
import { SOUNDSCAPES, SOUND_LIMITS, Sound, addSounds, loadSounds, parseEffect, parseRecipe, parseSounds, type Scape } from './sound';
import { Store, type Row } from './store';
import { MAX_RECENT, fold, matchScore, parseLists, pushRecent, searchPieces, toggleFav } from './ui/library';

describe('Store', () => {
  it('converges regardless of delivery order', () => {
    const rows: Row[] = [
      ['b:0,0,0', { i: 'grass' }, 10, 'aa'],
      ['b:0,0,0', { i: 'stone' }, 12, 'bb'],
      ['b:0,0,0', null, 11, 'cc'],
      ['m:1', { x: 1 }, 5, 'aa'],
      ['m:1', { x: 2 }, 5, 'bb'], // same time: higher author id wins
    ];
    const a = new Store('a'), b = new Store('b');
    rows.forEach((r) => a.merge(r));
    [...rows].reverse().forEach((r) => b.merge(r));
    expect(a.dump().sort()).toEqual(b.dump().sort());
    expect(a.get('b:0,0,0')).toEqual({ i: 'stone' });
    expect(a.get('m:1')).toEqual({ x: 2 });
  });

  it('keeps deletions as tombstones that beat older writes', () => {
    const s = new Store('a');
    s.merge(['k', 1, 10, 'x']);
    s.merge(['k', null, 20, 'x']);
    expect(s.merge(['k', 2, 15, 'y'])).toBe(false);
    expect(s.get('k')).toBeNull();
    expect([...s.keys('k')]).toEqual([]);
  });

  it('local writes always win over what was seen before', () => {
    const s = new Store('a');
    const out: Row[] = [];
    s.onLocal = (r) => out.push(r);
    s.merge(['k', 1, Date.now() + 60_000, 'z']); // a peer with a fast clock
    s.set('k', 2);
    expect(s.get('k')).toBe(2);
    expect(out).toHaveLength(1);
  });
});

describe('boards', () => {
  it('keeps each board\'s pieces apart while sharing table-wide keys', () => {
    const s = new Store('a');
    const seen: string[] = [];
    s.onChange = (k) => seen.push(k);
    s.set('b:0,0,0', { i: 'grass' });
    s.set('gm:a', true);
    s.setBoard('cave');
    expect(s.get('b:0,0,0')).toBeNull();
    expect(s.get('gm:a')).toBe(true);
    s.set('b:1,0,0', { i: 'stone' });
    s.set('turn', { id: 'x', round: 1 });
    expect([...s.keys('b:')]).toEqual(['b:1,0,0']);
    expect(s.entries.has('@cave/b:1,0,0')).toBe(true);
    s.merge(['b:9,9,9', { i: 'dirt' }, Date.now() + 5, 'z']); // a peer edits the main board meanwhile
    expect(seen).toEqual(['b:0,0,0', 'gm:a', 'b:1,0,0', 'turn']); // ...which this view does not hear about
    s.setBoard('');
    expect([...s.keys('b:')].sort()).toEqual(['b:0,0,0', 'b:9,9,9']);
    expect(s.get('turn')).toBeNull();
  });
});

describe('room crypto', () => {
  it('round-trips small and large payloads, and rejects other rooms', async () => {
    const a = await deriveRoom('Secret-Code-1');
    const same = await deriveRoom('  secret-code-1 ');
    const other = await deriveRoom('secret-code-2');
    expect(same.tag).toBe(a.tag);
    expect(other.tag).not.toBe(a.tag);
    const big = Array.from({ length: 2000 }, (_, i) => [`b:${i},0,0`, { i: 'grass' }, i, 'aa']);
    for (const data of [{ y: 'chat', m: 'hi 🐇' }, big]) {
      const sealed = await seal(a.key, data);
      expect(await unseal(same.key, sealed)).toEqual(data);
      await expect(unseal(other.key, sealed)).rejects.toThrow();
    }
  });
});

describe('dice', () => {
  it('builds every die with the right faces, numbered like real dice', () => {
    const faces: Record<string, number> = { d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20 };
    for (const [kind, n] of Object.entries(faces)) {
      const sh = shape(kind as Kind);
      expect(sh.faces.length, kind).toBe(n);
      if (kind === 'd4') continue;
      expect([...sh.labels].sort((a, b) => a - b), kind).toEqual(Array.from({ length: n }, (_, i) => (kind === 'd10' ? i : i + 1)));
      sh.normals.forEach((m, f) => { // opposite faces share a constant sum
        const opp = sh.normals.findIndex((o) => o.dot(m) < -0.9999);
        expect(sh.labels[f] + sh.labels[opp], kind).toBe(kind === 'd10' ? 9 : n + 1);
      });
    }
  });

  it('reads the face that points up', () => {
    const sh = shape('d20');
    sh.normals.forEach((n, f) => {
      const q = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 1, 0));
      expect(reading('d20', q)).toBe(sh.labels[f]);
    });
  });

  it('maps labels to values, including percentile dice', () => {
    expect(rollValues(['d10', 'd10'], [0, 7])).toEqual([10, 7]);
    expect(rollValues(kindsFor(3, 100)!, [0, 0, 4, 2, 0, 5])).toEqual([100, 42, 5]);
    expect(rollValues(['d6', 'd100', 'd10', 'd10'], [3, 9, 0, 0])).toEqual([3, 90, 10]); // mixed hands
    expect(kindsFor(2, 100)).toEqual(['d100', 'd10', 'd100', 'd10']);
    expect(kindsFor(1, 7)).toBeNull();
    expect(kindsFor(13, 6)).toBeNull();
  });

  it('bounces dice off the pieces standing on the table', async () => {
    const kinds = kindsFor(4, 6)!;
    const starts = kinds.map((_, i) => ({ p: [-3, 1.2, -1.5 + i] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] }));
    // Thrown hard at a wall across the table: none gets through it. Without the wall they do.
    const wall = { p: [1, 1.5, 0] as [number, number, number], h: [0.1, 1.5, 6] as [number, number, number] };
    const far = async (solids: typeof wall[]) => Math.max(...decode(await simulate(kinds, starts, [14, 0, 0], [0, 0, 0], new Store('a'), 6, solids))!.pos.flatMap((d) => d.map((p) => p.x)));
    expect(await far([wall])).toBeLessThan(1);
    expect(await far([])).toBeGreaterThan(1.5);
    // A figure (an upright cylinder) in the way: dice end up around it, never inside it (a d6 lying against it is a quarter of a cell from its side).
    const mini = { p: [0, 0.6, 0] as [number, number, number], h: [0.36, 0.6, 0] as [number, number, number], round: true };
    const t = decode(await simulate(kinds, starts.map((s) => ({ ...s, p: [-3, 1.2, 0] as [number, number, number] })), [9, 0, 0], [0, 0, 0], new Store('a'), 6, [mini]))!;
    t.pos.forEach((d) => { const end = d[d.length - 1]; if (end.y < 1) expect(Math.hypot(end.x, end.z)).toBeGreaterThan(0.36 + 0.2); });
  });

  it('simulates a throw onto terrain that settles flat and replays to the same result', async () => {
    const store = new Store('a');
    for (let x = -2; x < 2; x++) for (let z = -2; z < 2; z++) store.set(`b:${x},0,${z}`, { i: 'grass' });
    const kinds = kindsFor(3, 6)!.concat(kindsFor(1, 20)!, kindsFor(1, 4)!, kindsFor(1, 100)!);
    const starts = kinds.map((_, i) => ({ p: [-2 + i * 0.6, 2.5, 3] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] }));
    const t = await simulate(kinds, starts, [2, 0, -9], [0, 1, 0], store);
    expect(t.q[0].slice(0, 3)).toEqual([-200, 150, 300]); // starts exactly where the hand let go
    expect(t.n).toBeGreaterThan(20);
    expect(t.n).toBeLessThan(190); // came to rest before the time limit
    const labels = results(t)!;
    expect(labels).toHaveLength(7);
    expect(results(JSON.parse(JSON.stringify(t)))).toEqual(labels); // survives the wire
    labels.slice(0, 3).forEach((l) => expect([1, 2, 3, 4, 5, 6]).toContain(l));
    // Every die ended inside the tray, resting on the table (y=0) or on the grass (y=1), not mid-air.
    t.q.forEach((d) => {
      const end = [0, 1, 2].map((c) => d.reduce((s, v, i) => (i % 7 === c ? s + v : s), 0) / 100);
      expect(Math.abs(end[0])).toBeLessThan(6.5);
      expect(Math.abs(end[2])).toBeLessThan(6.5);
      expect(end[1] + 1).toBeGreaterThan(0.1);
      expect(end[1] + 1).toBeLessThan(1.6);
    });
    expect(results({ ...t, n: t.n + 1 })).toBeNull(); // malformed recordings are rejected
  });
});

describe('table rules', () => {
  const mini = (x: number, z: number, extra: Partial<MiniVal> = {}): MiniVal => ({ x, y: 0, z, k: 'knight', c: '#fff', n: '', r: 0, s: 1, ...extra });

  it('is free play until someone is GM, then only the GM and owners have power', () => {
    const s = new Store('gm');
    expect(fullPowers(s, 'kid')).toBe(true);
    s.set('gm:gm', true);
    expect(fullPowers(s, 'gm')).toBe(true);
    expect(fullPowers(s, 'kid')).toBe(false);
    expect(canControl(s, 'kid', mini(0, 0))).toBe(false);
    expect(canControl(s, 'kid', mini(0, 0, { o: 'kid' }))).toBe(true);
    expect(canControl(s, 'kid', mini(0, 0, { o: '*' }))).toBe(true);
    s.set('gm:gm', null);
    expect(fullPowers(s, 'kid')).toBe(true);
  });

  it('lets everyone build when the GM says so, and keeps what is the GM\'s with the GM', () => {
    const s = new Store('gm');
    expect(canBuild(s, 'kid')).toBe(true); // no GM: free play, as it always was
    s.set('gm:gm', true);
    expect(canBuild(s, 'gm')).toBe(true);
    expect(canBuild(s, 'kid')).toBe(false);
    s.set('set:free', true);
    expect(canBuild(s, 'kid')).toBe(true);
    expect(fullPowers(s, 'kid')).toBe(false);
    expect(canControl(s, 'kid', mini(0, 0))).toBe(false);
    expect(miniShown(s, 'kid', mini(0, 0, { h: true }), eyesOf(s, 'kid'))).toBe('no');
    for (const not of [false, 1, 'yes', null]) { s.set('set:free', not); expect(canBuild(s, 'kid')).toBe(false); } // only `true` opens it
  });

  it('blocks line of sight with walls but not with water or over low cover', () => {
    const s = new Store('gm');
    const a = mini(0, 0), b = mini(4, 0);
    expect(sees(s, a, b)).toBe(true);
    s.set('b:2,0,0', { i: 'water' });
    expect(sees(s, a, b)).toBe(true);
    s.set('b:2,0,0', { i: 'stone' });
    expect(sees(s, a, b)).toBe(false); // a one-block wall hides head and feet
    expect(sees(s, mini(0, 0, { e: 3 }), b)).toBe(true); // ...unless you fly above it
  });

  it('shows players only what they should see', () => {
    const s = new Store('gm');
    s.set('gm:gm', true);
    const hero = mini(0, 0, { o: 'kid' }), goblin = mini(4, 0), lurker = mini(1, 1, { h: true });
    s.set('m:hero', hero);
    s.set('m:goblin', goblin);
    expect(miniShown(s, 'gm', lurker, null)).toBe('ghost');
    expect(miniShown(s, 'kid', lurker, null)).toBe('no');
    expect(miniShown(s, 'kid', goblin, eyesOf(s, 'kid'))).toBe('yes'); // line of sight is off by default
    s.set('set:los', true);
    s.set('b:2,0,0', { i: 'stone' });
    s.set('b:2,1,0', { i: 'stone' });
    expect(miniShown(s, 'kid', goblin, eyesOf(s, 'kid'))).toBe('no');
    expect(miniShown(s, 'kid', hero, eyesOf(s, 'kid'))).toBe('yes');
    expect(miniShown(s, 'other', goblin, eyesOf(s, 'other'))).toBe('yes'); // spectators without a mini see the open table
    s.set('set:los', false);
    s.set('f:4,0', true);
    expect(miniShown(s, 'kid', goblin, eyesOf(s, 'kid'))).toBe('no'); // under fog
    expect(miniShown(s, 'gm', goblin, null)).toBe('yes');
  });

  it('runs the turn order by initiative and counts rounds', () => {
    const s = new Store('gm');
    s.set('m:a', mini(0, 0, { ini: 12 }));
    s.set('m:b', mini(1, 0, { ini: 18 }));
    s.set('m:c', mini(2, 0));
    expect(turnOrder(s).map((o) => o.id)).toEqual(['b', 'a']);
    const seq: string[] = [];
    for (let i = 0; i < 4; i++) { const t = nextTurn(s)!; s.set('turn', t); seq.push(`${t.id}${t.round}`); }
    expect(seq).toEqual(['b1', 'a1', 'b2', 'a2']);
    expect(measure([0.5, 0, 0.5], [3.5, 0, 4.5])).toEqual({ cells: 5, feet: 25 });
  });
});

describe('lights', () => {
  it('steps a light through its strengths and back, keeping what else it is', () => {
    let v: { i: string; r?: number; l?: number } = { i: 'torch', r: 2 };
    const seen = [];
    for (let i = 0; i < 4; i++) { v = nextLight(v); seen.push(v.l ?? 1); expect(v.i).toBe('torch'); expect(v.r).toBe(2); }
    expect(seen).toEqual([2, 0.5, 0, 1]);
    expect(v).toEqual({ i: 'torch', r: 2 }); // back to normal leaves no trace
  });
});

describe('edge walls', () => {
  const mini = (x: number, z: number): MiniVal => ({ x, y: 0, z, k: 'knight', c: '#fff', n: '', r: 0, s: 1 });

  it('gives every edge one key, whichever side you come from', () => {
    expect(edgeBetween(0, 2, 5, 3, 5)).toBe(ek(3, 0, 5, 'w'));
    expect(edgeBetween(0, 3, 5, 2, 5)).toBe(ek(3, 0, 5, 'w'));
    expect(edgeBetween(1, 2, 5, 2, 4)).toBe(ek(2, 1, 5, 'n'));
  });

  it('stops sight at a wall on the edge, but not at a window, a doorway or over the top', () => {
    const s = new Store('gm');
    const a = mini(0, 0), b = mini(1, 0);
    expect(sees(s, a, b)).toBe(true);
    s.set(ek(1, 0, 0, 'w'), { i: 'wall' });
    expect(sees(s, a, b)).toBe(false); // neighbours, with a wall between them
    expect(sees(s, b, a)).toBe(false);
    expect(sees(s, a, mini(0, 1))).toBe(true); // nothing on that side
    s.set(ek(1, 0, 0, 'w'), { i: 'wallwin' });
    expect(sees(s, a, b)).toBe(true);
    s.set(ek(1, 0, 0, 'w'), { i: 'walldoor' });
    expect(sees(s, a, b)).toBe(true);
    s.set(ek(1, 0, 0, 'w'), { i: 'wall' });
    expect(sees(s, { ...a, e: 2 }, { ...b, e: 2 })).toBe(true);
  });

  it('cannot be peeked round at a closed corner', () => {
    const s = new Store('gm');
    s.set(ek(1, 0, 0, 'w'), { i: 'wall' });
    s.set(ek(0, 0, 1, 'n'), { i: 'wall' });
    expect(sees(s, mini(0, 0), mini(1, 1))).toBe(false);
    s.set(ek(0, 0, 1, 'n'), null);
    expect(sees(s, mini(0, 0), mini(1, 1))).toBe(true);
  });

  it('outlines a room with one doorway and no window beside a corner', () => {
    const edges = roomEdges(0, 4, 0, 2, 1, false);
    expect(edges.length).toBe(2 * 5 + 2 * 3);
    expect(new Set(edges.map(([k]) => k)).size).toBe(edges.length);
    expect(edges.filter(([, i]) => i === 'walldoor').map(([k]) => k)).toEqual([ek(2, 1, 3, 'n')]);
    const at = new Map(edges);
    for (const k of [ek(0, 1, 0, 'n'), ek(4, 1, 0, 'n'), ek(0, 1, 0, 'w'), ek(0, 1, 2, 'w'), ek(5, 1, 0, 'w')]) expect(at.get(k)).toBe('wall');
    expect(at.get(ek(2, 1, 0, 'n'))).toBe('wallwin');
    expect(roomEdges(0, 2, 0, 2, 1, true).every(([, i]) => ['wallwood', 'woodwin', 'walldoor'].includes(i))).toBe(true);
  });

  it('belongs to its board', () => {
    const s = new Store('gm');
    s.set(ek(0, 0, 0, 'n'), { i: 'wall' });
    s.setBoard('cellar');
    expect([...s.keys('w:')]).toEqual([]);
    s.setBoard('');
    expect([...s.keys('w:')]).toEqual([ek(0, 0, 0, 'n')]);
  });
});

describe('shaping the land', () => {
  const land = () => {
    const s = new Store('gm');
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) s.set(`b:${x},0,${z}`, { i: 'grass' });
    return { s, put: (k: string, v: unknown) => s.set(k, v) };
  };

  it('raises and lowers ground a level, carrying what stands on it', () => {
    const { s, put } = land();
    s.set('b:1,1,1', { i: 'tree' });
    s.set('m:a', { x: 1, y: 1, z: 1, k: 'knight', c: '#fff', n: '', r: 0, s: 1 });
    expect(sculpt(s, 1, 1, 1, put)).toBe(true);
    expect(columnTop(s, 1, 1)).toEqual({ y: 1, id: 'grass' });
    expect(s.get('b:1,2,1')).toEqual({ i: 'tree' });
    expect(s.get<MiniVal>('m:a')!.y).toBe(2);
    expect(sculpt(s, 1, 1, -1, put)).toBe(true);
    expect(columnTop(s, 1, 1)).toEqual({ y: 0, id: 'grass' });
    expect(s.get('b:1,1,1')).toEqual({ i: 'tree' });
    expect(s.get('b:1,2,1')).toBeNull();
    expect(s.get<MiniVal>('m:a')!.y).toBe(1);
  });

  it('carries a wall up with the ground it stands on, unless the ground beside it stays', () => {
    const { s, put } = land();
    s.set(ek(1, 1, 1, 'n'), { i: 'wall' }); // between (1,0) and (1,1)
    s.set(ek(1, 2, 1, 'n'), { i: 'wallwood' }); // a storey on top of it
    sculpt(s, 1, 1, 1, put);
    expect(s.get(ek(1, 1, 1, 'n'))).toEqual({ i: 'wall' }); // (1,0) is still at its level: it stays
    sculpt(s, 1, 0, 1, put);
    expect(s.get(ek(1, 1, 1, 'n'))).toBeNull(); // now both sides have risen: so has the wall
    expect(s.get(ek(1, 2, 1, 'n'))).toEqual({ i: 'wall' });
    expect(s.get(ek(1, 3, 1, 'n'))).toEqual({ i: 'wallwood' });
    sculpt(s, 1, 0, -1, put);
    sculpt(s, 1, 1, -1, put);
    expect(s.get(ek(1, 1, 1, 'n'))).toEqual({ i: 'wall' });
    expect(s.get(ek(1, 2, 1, 'n'))).toEqual({ i: 'wallwood' });
    expect(s.get(ek(1, 3, 1, 'n'))).toBeNull();
  });

  it('never digs through the last layer, and leaves floors alone', () => {
    const { s, put } = land();
    s.set('b:1,1,1', null);
    expect(sculpt(s, 0, 0, -1, put)).toBe(false);
    expect(columnTop(s, 0, 0)).toEqual({ y: 0, id: 'grass' });
    s.set('b:2,0,2', { i: 'wood' });
    expect(sculpt(s, 2, 2, 1, put)).toBe(false);
    expect(sculpt(s, 9, 9, 1, put)).toBe(true); // bare table: new ground appears
    expect(columnTop(s, 9, 9)).toEqual({ y: 0, id: 'grass' });
  });

  it('levels a column to a height and repaints its surface', () => {
    const { s, put } = land();
    levelTo(s, 0, 0, 3, put);
    expect(columnTop(s, 0, 0)).toEqual({ y: 3, id: 'grass' });
    levelTo(s, 0, 0, 1, put);
    expect(columnTop(s, 0, 0)).toEqual({ y: 1, id: 'grass' });
    expect(s.get('b:0,2,0')).toBeNull();
    resurface(s, 0, 0, 'sand', put);
    expect(columnTop(s, 0, 0)).toEqual({ y: 1, id: 'sand' });
    expect(s.get('b:0,0,0')).toEqual({ i: 'grass' }); // only the surface changes
  });

  it('grows what suits the ground, the same for everyone, and reeds by the water', () => {
    const kinds = (ground: string, wet = false) => {
      const seen = new Set<string>();
      for (let x = 0; x < 40; x++) for (let z = 0; z < 40; z++) { const p = dressing(ground, x, z, wet); if (p) seen.add(p); }
      return seen;
    };
    expect(kinds('sand').has('cactus')).toBe(true);
    expect(kinds('sand').has('pine')).toBe(false);
    expect([...kinds('snow')].every((p) => ['pine', 'rock', 'deadtree'].includes(p))).toBe(true);
    expect([...kinds('grass', true)]).toEqual(['reeds']);
    for (const p of [...kinds('grass'), ...kinds('moss'), ...kinds('basalt'), ...kinds('mud'), ...kinds('meadow'), ...kinds('dirt'), ...kinds('clay')]) expect(PROPS[p], p).toBeTruthy();
    expect(dressing('grass', 7, 3, false)).toBe(dressing('grass', 7, 3, false));
    let open = 0;
    for (let x = 0; x < 40; x++) for (let z = 0; z < 40; z++) if (!dressing('grass', x, z, false)) open++;
    expect(open / 1600).toBeGreaterThan(0.6); // a wood you can still walk through

    const { s, put } = land();
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) grow(s, x, z, put);
    const first = JSON.stringify(s.dump().map(([k, v]) => [k, v]).sort());
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) grow(s, x, z, put);
    expect(JSON.stringify(s.dump().map(([k, v]) => [k, v]).sort())).toBe(first);
  });
});

// The data the app ships with, read as the app reads it (there are no node types in this project).
const { readFile } = await import('node:fs/promises' as string) as { readFile: (path: string, enc: string) => Promise<string> };
const file = async (url: string): Promise<unknown> => JSON.parse(await readFile(url, 'utf8'));
const knownPiece: KnownPiece = (kind, id) => id in (kind === 'block' ? BLOCKS : kind === 'prop' ? PROPS : EDGES);
addPresets(await loadPresets('public/gens', knownPiece, file));
addSounds(await loadSounds('public/sounds', file));
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16); };

describe('scene generators', () => {
  const themes = Object.keys(THEMES) as Theme[];
  // Every preset that ships is put through the checks below, the four first generators and the newer ones alike.
  const generate = (o: GenOpts, prior?: GenRoom[], fixed?: boolean) => build(o, PRESETS[o.theme], prior, fixed);
  const opts = (theme: Theme, seed = 7, v = 2): GenOpts => ({ theme, seed, size: v, density: v, detail: v });
  /** Cells you can walk to from a start, over floor, not through walls. */
  const reach = (edits: Map<string, { i: string }>, start: string, floors: (id: string) => boolean): Set<string> => {
    const seen = new Set([start]), todo = [start];
    while (todo.length) {
      const [x, z] = todo.pop()!.split(',').map(Number);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = `${x + dx},${z + dz}`, ground = edits.get(`b:${x + dx},0,${z + dz}`);
        if (seen.has(k) || !ground || !floors(ground.i)) continue;
        const wall = edits.get(between(1, x, z, x + dx, z + dz));
        if (wall && wall.i !== 'walldoor') continue;
        seen.add(k);
        todo.push(k);
      }
    }
    return seen;
  };

  it('builds the same scene from the same numbers, and another from another seed', () => {
    for (const t of themes) {
      const a = JSON.stringify(generate(opts(t)).edits);
      expect(JSON.stringify(generate(opts(t)).edits)).toBe(a);
      expect(JSON.stringify(generate(opts(t, 8)).edits)).not.toBe(a);
    }
  });

  it('uses only pieces the library has, inside its bounds, at every slider setting', () => {
    for (const t of themes) for (const v of [0, 2, 4]) for (const seed of [1, 2, 3]) {
      const { edits, bounds: [x0, x1, z0, z1] } = generate(opts(t, seed, v));
      expect(edits.length).toBeGreaterThan(20);
      expect(edits.length).toBeLessThan(6000);
      for (const [k, val] of edits) {
        const id = (val as { i: string }).i, [x, , z] = k.slice(2).split(',').map(Number);
        if (k.startsWith('w:')) expect(EDGES[id], `${t} ${id}`).toBeTruthy();
        else expect(BLOCKS[id] ?? PROPS[id], `${t} ${id}`).toBeTruthy();
        expect(x >= x0 && x <= x1 + 1 && z >= z0 && z <= z1 + 1, `${t} ${k}`).toBe(true);
      }
    }
  });

  it('never stands a prop in mid-air or inside a block', () => {
    for (const t of themes) {
      const map = new Map(generate(opts(t, 5, 4)).edits) as Map<string, { i: string }>;
      for (const [k, v] of map) {
        if (!k.startsWith('b:') || !PROPS[v.i]) continue;
        const [x, y, z] = k.slice(2).split(',').map(Number), under = map.get(`b:${x},${y - 1},${z}`);
        expect(under && BLOCKS[under.i], `${t} ${k} ${v.i}`).toBeTruthy();
      }
    }
  });

  it('joins every dungeon room to every other through its doorways', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { edits, rooms } = generate(opts('dungeon', seed, seed % 5));
      const map = new Map(edits) as Map<string, { i: string }>;
      expect(rooms.length).toBeGreaterThan(2);
      const seen = reach(map, `${rooms[0].x0},${rooms[0].z0}`, () => true);
      for (const q of rooms) for (let x = q.x0; x <= q.x1; x++) for (let z = q.z0; z <= q.z1; z++) expect(seen.has(`${x},${z}`), `seed ${seed}`).toBe(true);
      expect(edits.some(([, v]) => (v as { i: string }).i === 'walldoor')).toBe(true);
    }
  });

  it('redoes one room without touching the rest, and keeps locked rooms through a new layout', () => {
    for (const theme of ['dungeon', 'tavern'] as const) {
      const a = generate(opts(theme, 3, 4));
      const again = generate(opts(theme, 3, 4), a.rooms, true);
      expect(JSON.stringify(again.edits)).toBe(JSON.stringify(a.edits)); // nothing rerolled: nothing moves
      const which = 1, q = a.rooms[which];
      const b = generate(opts(theme, 3, 4), a.rooms.map((r, i) => (i === which ? { ...r, seed: r.seed + 1 } : r)), true);
      const before = new Map(a.edits.map(([k, v]) => [k, JSON.stringify(v)])), after = new Map(b.edits.map(([k, v]) => [k, JSON.stringify(v)]));
      let changed = 0;
      for (const k of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(k) === after.get(k)) continue;
        changed++;
        const [x, , z] = k.slice(2).split(',').map(Number);
        expect(k.startsWith('b:') && x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1, `${theme} ${k}`).toBe(true);
      }
      expect(changed).toBeGreaterThan(0);
    }
    // A new dungeon around a locked room: the room is where it was, furnished as it was.
    const a = generate(opts('dungeon', 3, 4)), kept = { ...a.rooms[2], lock: true };
    const b = generate(opts('dungeon', 99, 4), a.rooms.map((r, i) => (i === 2 ? kept : r)));
    expect(b.rooms.filter((r) => r.lock)).toEqual([kept]);
    expect(b.rooms.length).toBeGreaterThan(3);
    const inside = (edits: [string, unknown][]) => new Map(edits.filter(([k]) => {
      const [x, y, z] = k.slice(2).split(',').map(Number);
      return k.startsWith('b:') && y === 1 && x >= kept.x0 && x <= kept.x1 && z >= kept.z0 && z <= kept.z1;
    }).map(([k, v]) => [k, JSON.stringify(v)]));
    const was = inside(a.edits), now = inside(b.edits);
    expect(was.size).toBeGreaterThan(2);
    let same = 0;
    for (const [k, v] of now) { expect(was.get(k) ?? v).toBe(v); if (was.has(k)) same++; } // nothing moved or changed
    expect(same).toBeGreaterThanOrEqual(was.size - 3); // only what stood in a new doorway is gone
    const map = new Map(b.edits) as Map<string, { i: string }>;
    expect(reach(map, `${b.rooms[0].x0},${b.rooms[0].z0}`, () => true).has(`${kept.x0},${kept.z0}`)).toBe(true);
  });

  it('digs one cave you can walk the whole of', () => {
    for (const seed of [1, 2, 3]) {
      const map = new Map(generate(opts('cave', seed)).edits) as Map<string, { i: string }>;
      const walk = (id: string) => id !== 'basalt';
      const open = [...map].filter(([k, v]) => /^b:-?\d+,0,/.test(k) && walk(v.i)).map(([k]) => k.slice(2).split(',')).map(([x, , z]) => `${x},${z}`);
      expect(open.length).toBeGreaterThan(60);
      expect(reach(map, open[0], walk).size).toBe(open.length);
    }
  });

  it('the four first generators, now data, build exactly the scenes they built as code', () => {
    // Taken from the generators as they were before any of their pieces moved into public/gens.
    const before: Record<string, string> = { forest: '2e3d38cb:1562076', dungeon: 'e8d18725:921805', cave: '84b6d2ca:1899971', tavern: 'd7aa7b4c:533372' };
    for (const theme of Object.keys(before)) {
      let all = '';
      for (let seed = 1; seed <= 12; seed++) for (let v = 0; v <= 4; v++) all += JSON.stringify(generate({ theme, seed: seed * 7919, size: v, density: (v + seed) % 5, detail: (v * 2 + seed) % 5 }));
      expect(`${fnv(all)}:${all.length}`, theme).toBe(before[theme]);
    }
  });

  it('every preset file that ships is read whole, and the list offers the seven of them', async () => {
    const names = await file('public/gens/index.json') as string[];
    expect(Object.keys(PRESETS)).toEqual(names);
    expect(names).toEqual(['forest', 'dungeon', 'cave', 'tavern', 'cove', 'crypt', 'hold']);
    for (const id of names) expect(PRESETS[id], id).toEqual(await file(`public/gens/${id}.json`)); // nothing dropped or filled in
    expect(THEMES.forest).toMatchObject({ name: 'Wilderness', icon: 'tree', sliders: ['Size', 'Growth', 'Hills'] });
    expect(roomName(PRESETS.dungeon, 'treasure')).toBe('Treasury');
    expect(roomName(PRESETS.hold, 'cabin')).toBe("Captain's cabin");
    expect(roomName(null, 'nowhere')).toBe('nowhere');
  });

  it('the new presets are their own places, made of pieces the old ones never used', () => {
    const ids = (theme: string, seed: number) => new Set(generate(opts(theme, seed, 3)).edits.map(([, v]) => (v as { i: string }).i));
    const cove = ids('cove', 4), crypt = ids('crypt', 4), hold = ids('hold', 4);
    for (const id of ['sand', 'water', 'palm']) expect(cove.has(id), id).toBe(true);
    expect(['barrel', 'chest', 'crate'].some((id) => [1, 2, 3, 4, 5].some((seed) => ids('cove', seed).has(id)))).toBe(true);
    expect(cove.has('moss') || cove.has('pine')).toBe(false);
    for (const id of ['slate', 'coffin', 'candles', 'wall', 'walldoor']) expect(crypt.has(id), id).toBe(true);
    expect(crypt.has('torch') || crypt.has('stone')).toBe(false);
    for (const id of ['darkwood', 'water', 'wallwood', 'barrel']) expect(hold.has(id), id).toBe(true);
    expect(generate(opts('hold', 4)).rooms.map((q) => q.kind)).toEqual(['hold', 'galley', 'cabin']);
    // A cove has a sea along one side: a good share of its far edge is water.
    const map = new Map(generate(opts('cove', 4)).edits) as Map<string, { i: string }>;
    expect([...map].filter(([k, v]) => /^b:-?\d+,0,11$/.test(k) && v.i === 'water').length).toBeGreaterThan(12);
    // A crypt's rooms join up like any dungeon's.
    const { edits, rooms } = generate(opts('crypt', 2, 3)), seen = reach(new Map(edits) as Map<string, { i: string }>, `${rooms[0].x0},${rooms[0].z0}`, () => true);
    expect(rooms[0].kind).toBe('antechamber');
    for (const q of rooms) expect(seen.has(`${q.x1},${q.z1}`)).toBe(true);
  });

  it('reads a preset somebody else wrote: unknown pieces go, numbers are clamped, and it still builds', () => {
    const hostile = parsePreset({
      id: 'ada:moon', name: '  Moonbase  ', icon: '<svg onload=alert(1)>', algo: 'dungeon', sliders: ['A very long slider label indeed', 7], run: 'alert(1)',
      palette: { floor: 'moonrock', corridor: 'cobble', walls: [{ solid: 'forcefield', door: 'walldoor' }, { solid: 'wall', window: 'porthole', door: 'airlock' }], light: 'lamp', stream: 99, sea: -3, shore: 'x', dress: { cobble: [['rock', 5000], ['laser', 5], ['bush', 20]], nope: 'grow' } },
      rooms: [...Array(40).fill(0).map((_, i) => ({ kind: `r${i}`, name: 'R'.repeat(99), centre: 'reactor', walls: ['crate', 'robot', ...Array(30).fill('barrel')], floor: 'rug', extra: 50 })), { kind: 'Bad Kind' }, { kind: 'r1' }],
    }, knownPiece)!;
    expect(hostile).toMatchObject({ id: 'ada:moon', name: 'Moonbase', icon: 'spark', algo: 'dungeon', sliders: ['A very long sl', 'Density', 'Detail'] });
    expect(hostile.palette).toEqual({ floor: 'cobble', corridor: 'cobble', walls: [{ solid: 'wall' }], stream: 4, sea: 0, shore: [], dress: { cobble: [['rock', 1000]] } });
    expect(hostile.rooms.length).toBe(MAX_ROOM_KINDS);
    expect(hostile.rooms[0]).toEqual({ kind: 'r0', name: 'R'.repeat(24), walls: ['crate', ...Array(6).fill('barrel')], floor: [], extra: 2 });
    expect('run' in hostile).toBe(false);
    // Nothing a parsed preset can hold stops a scene being built, of whichever kind, from pieces the library has.
    const sparse = (algo: string, palette: object = { path: 'stone', table: 'ghost-table' }) => parsePreset({ id: 'x', name: 'X', algo, palette }, knownPiece)!;
    for (const preset of [hostile, sparse('wilderness'), sparse('dungeon'), sparse('cave'), sparse('building'), sparse('building', { rock: 'basalt', walls: [{ solid: 'wall' }] })]) {
      for (const seed of [1, 2]) for (const v of [0, 4]) {
        const { edits } = build({ theme: preset.id, seed, size: v, density: v, detail: v }, preset);
        expect(edits.length, preset.algo).toBeGreaterThan(20);
        for (const [k, val] of edits) expect((k.startsWith('w:') ? EDGES : { ...BLOCKS, ...PROPS })[(val as { i: string }).i], `${preset.algo} ${k}`).toBeTruthy();
      }
    }
    expect(sparse('building').rooms.map((q) => q.kind)).toEqual(['room1', 'room2', 'room3']);
    // Not a preset at all: no id, no name, a way of building this app does not have, or not one block it knows.
    for (const bad of [null, 7, 'cave', [], {}, { id: 'x', name: 'X', algo: 'maze', palette: { floor: 'stone' } }, { id: 'Bad Id', name: 'X', algo: 'cave', palette: { rock: 'stone' } },
      { id: 'x', name: '', algo: 'cave', palette: { rock: 'stone' } }, { id: 'x', name: 'X', algo: 'cave', palette: { rock: 'moonrock' } }, { id: 'x', name: 'X', algo: 'cave' }]) expect(parsePreset(bad, knownPiece)).toBeNull();
  });

  it('offers the presets it can read and skips the rest', async () => {
    const files: Record<string, unknown> = { 'd/index.json': ['a', '../x', 'gone', 'bad', 7], 'd/a.json': { id: 'a', name: 'A', algo: 'cave', palette: { rock: 'stone' } }, 'd/bad.json': { id: 'bad', name: 'B', algo: 'spiral' } };
    const get = async (url: string) => { if (!(url in files)) throw new Error(url); return files[url]; };
    expect((await loadPresets('d', knownPiece, get)).map((q: Preset) => q.id)).toEqual(['a']);
    expect(await loadPresets('nowhere', knownPiece, get)).toEqual([]);
  });

  it('builds a tavern you can enter, with every room reachable from the yard', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { edits, rooms, bounds } = generate(opts('tavern', seed, seed));
      const map = new Map(edits) as Map<string, { i: string }>;
      const seen = reach(map, `${bounds[0]},${bounds[2]}`, () => true);
      for (const q of rooms) expect(seen.has(`${q.x0},${q.z0}`), `${q.kind} seed ${seed}`).toBe(true);
      expect(rooms.map((q) => q.kind)).toEqual(['hall', 'store', 'bedroom']);
    }
  });
});

describe('library', () => {
  it('shelves every block, prop and mini exactly once, and every piece builds', () => {
    for (const [all, shelves] of [[BLOCKS, BLOCK_SHELVES], [PROPS, PROP_SHELVES], [MINIS, MINI_SHELVES]] as const) {
      const shelved = Object.values(shelves).flat();
      expect([...shelved].sort()).toEqual(Object.keys(all).sort());
    }
    for (const p of Object.values(PROPS)) expect(p.make!().children.length).toBeGreaterThan(0);
    for (const m of Object.values(MINIS)) expect(m.make!().length).toBeGreaterThan(0);
    expect(Object.keys(PROPS).length).toBeGreaterThan(45);
    expect(Object.keys(MINIS).length).toBeGreaterThan(20);
  });

  it('takes in a pack of pieces under its own namespace, and lets it go again without a trace', () => {
    const before = JSON.stringify([Object.keys(BLOCKS), Object.keys(PROPS), Object.keys(MINIS), BLOCK_SHELVES, PROP_SHELVES, MINI_SHELVES]);
    const heard: string[] = [], stop = onRegistry((ns) => heard.push(ns));
    const mesh = { geometry: new THREE.BoxGeometry(1, 1, 1), material: new THREE.MeshStandardMaterial() };
    const ids = registerPack('ada', {
      blocks: { moonrock: { name: 'Moon rock', color: '#99a' } },
      props: { lamp: { name: 'Lamp', icon: '💡', make: () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())) }, sign: { name: 'Sign', icon: '🪧', mesh }, 'Bad Name': { name: 'x', icon: 'x', mesh }, empty: { name: 'Nothing to draw', icon: 'x' } },
      minis: { robot: { name: 'Robot', icon: '🤖', height: 1.1, mesh }, lamp: { name: 'Same name as the prop', icon: 'x', height: 1, mesh } },
      shelves: { blocks: { Terrain: ['moonrock'] }, props: { Space: ['lamp', 'sign', 'nope'], Nature: ['lamp'] }, minis: { Heroes: ['robot'] } },
    });
    expect(ids).toEqual(['ada:moonrock', 'ada:lamp', 'ada:sign', 'ada:robot']);
    expect(pieceId('ada', 'lamp')).toBe('ada:lamp');
    expect([namespaceOf('ada:lamp'), namespaceOf('tree')]).toEqual(['ada', '']);
    expect([kindOf('ada:moonrock'), kindOf('ada:lamp'), kindOf('ada:robot'), kindOf('knight'), kindOf('ada:nope'), kindOf('toString')]).toEqual(['block', 'prop', 'mini', 'mini', null, null]);
    expect(has.prop('ada:sign') && has.block('stone') && !has.prop('ada:robot') && !has.mini('constructor')).toBe(true);
    expect(PROP_SHELVES.Space).toEqual(['ada:lamp', 'ada:sign']);
    expect(PROP_SHELVES.Nature.at(-1)).toBe('ada:lamp');
    expect(BLOCK_SHELVES.Terrain.at(-1)).toBe('ada:moonrock');
    expect(MINI_SHELVES.Heroes.at(-1)).toBe('ada:robot');
    expect(registered()).toEqual(['ada']);
    // Ready geometry is shared by every copy; a made piece is merged once and shared the same way.
    const [a, b] = [makeProp('ada:sign'), makeProp('ada:sign')].map((g) => g.children[0] as THREE.Mesh);
    expect(a.geometry === mesh.geometry && b.geometry === mesh.geometry && a.material === mesh.material).toBe(true);
    const [c, d] = [makeProp('ada:lamp'), makeProp('ada:lamp')].map((g) => g.children[0] as THREE.Mesh);
    expect(c.geometry === d.geometry && c.material === d.material && !makeProp('ada:lamp').userData.pending).toBe(true);
    expect((makeMini('ada:robot')[0] as THREE.Mesh).geometry).toBe(mesh.geometry);
    // The same namespace again replaces what it held; other namespaces are their own.
    registerPack('ada', { props: { lamp: { name: 'Lamp 2', icon: '💡', mesh } } });
    registerPack('Not A Namespace', { props: { lamp: { name: 'x', icon: 'x', mesh } } });
    expect([PROPS['ada:lamp'].name, has.prop('ada:sign'), has.block('ada:moonrock'), PROP_SHELVES.Space, registered()]).toEqual(['Lamp 2', false, false, undefined, ['ada']]);
    expect((makeProp('ada:lamp').children[0] as THREE.Mesh).geometry).toBe(mesh.geometry); // not the shape baked for the old one
    unregisterPack('ada');
    unregisterPack('ada'); // nothing left to take out: nobody is told
    expect(heard).toEqual(['ada', 'ada', 'ada']);
    expect(JSON.stringify([Object.keys(BLOCKS), Object.keys(PROPS), Object.keys(MINIS), BLOCK_SHELVES, PROP_SHELVES, MINI_SHELVES])).toBe(before);
    stop();
    registerPack('ada', {});
    unregisterPack('ada');
    expect(heard.length).toBe(3);
  });

  it('stands a plain marker in for a piece it does not have, one shape for all of them', () => {
    const [a, b] = [makeProp('ada:gone'), makeProp('someday')];
    expect(a.userData.pending && b.userData.pending).toBe(true);
    const [m, n] = [a.children[0], b.children[0]] as THREE.Mesh[];
    expect(m.geometry === n.geometry && m.material === n.material).toBe(true);
    const [x, y] = [makeMini('ada:gone')[0], makeMini('__proto__')[0]] as THREE.Mesh[];
    expect(x.geometry === y.geometry && x.material === m.material).toBe(true);
    expect(makeProp('tree').userData.pending).toBeUndefined();
  });

  it('packs slabs into text and back', async () => {
    const slab = { w: 2, h: 1, d: 1, cells: [[0, 0, 0, { i: 'stone' }], [1, 0, 0, { i: 'door', r: 1 }]] };
    expect(await unpack(await pack(slab))).toEqual(slab);
  });
});

describe('lands as data', () => {
  it('reads a ground or a liquid strictly: clamped to what the shaders are made for, or not at all', () => {
    expect(parseGround({ name: 'Slime', color: '#11AA22', kind: 9, grain: 99, rough: -3, rise: 7, size: 1000, tags: ['hazard', 'Not A Tag', 'hazard', 7] }))
      .toEqual({ name: 'Slime', color: '#11aa22', kind: 2, grain: GRAINS - 1, rough: 0, rise: 0.5, size: 12, tags: ['hazard'] });
    expect(parseGround({ name: 'No colour' })).toBeNull();
    expect(parseGround({ name: 'x', color: 'red' })).toBeNull();
    const blood = parseLiquid({ name: 'Blood', color: '#700000', low: 9, bed: 'mud', glow: ['#ff0000', 500], look: { kind: 'steam', shallow: '#a00000', deep: '#300000', clear: 4, speed: -1 } })!;
    expect(blood.low).toBe(0.6);
    expect(blood.glow).toEqual(['#ff0000', 20]);
    expect(blood.look).toMatchObject({ kind: 'water', clear: 1, speed: 0, foam: 1 });
    expect(parseLiquid({ name: 'x', color: '#000000' })).toBeNull(); // nothing says how it looks
  });

  it('ships only lands that read back as written, each a block on the Terrain shelf', async () => {
    const raw = await file('src/lands.json') as { grounds: Record<string, unknown>; liquids: Record<string, unknown> };
    for (const [id, g] of Object.entries(raw.grounds)) expect(parseGround(g), id).toEqual(g);
    for (const [id, l] of Object.entries(raw.liquids)) {
      expect(parseLiquid(l), id).toEqual(l);
      expect(GROUND[LIQUID[id].bed], `${id} lies on a ground there is`).toBeTruthy();
    }
    for (const id of [...Object.keys(GROUND), ...Object.keys(LIQUID)]) {
      expect(BLOCKS[id], id).toBeTruthy();
      expect(BLOCK_SHELVES.Terrain).toContain(id);
      expect(PROPS[id] ?? MINIS[id] ?? EDGES[id], `${id} is the name of one thing only`).toBeUndefined();
    }
    expect(Object.keys(GROUND).length).toBeLessThanOrEqual(MAX_GROUNDS - MAX_THEME_LANDS); // room left for a theme's own
  });

  it('brings a theme\'s lands in under a namespace and takes them out again, without moving anyone\'s number', () => {
    const lands = parseLands({ grounds: { slime: { name: 'Slime', color: '#11aa22', grain: 8 }, 'Bad Name': { name: 'x', color: '#000000' }, grass: { name: 'Mine', color: '#000000' } },
      liquids: { blood: { name: 'Blood', color: '#700000', look: { shallow: '#a00000', deep: '#300000' }, tags: ['hazard'] } } })!;
    expect(Object.keys(lands.grounds)).toEqual(['slime', 'grass']);
    const before = [...GROUND_IDS];
    expect(registerLands('land', lands)).toEqual(['land:slime', 'land:grass', 'land:blood']);
    expect(GROUND.grass.name).toBe('Grass'); // the core's own is untouched: a theme's is `land:grass`
    expect(GROUND_IDS.slice(0, before.length)).toEqual(before);
    expect(tagsOf('land:blood')).toEqual(['hazard']);
    const t = buildTerrain(new Map([['0,0', { y: 0, id: 'land:slime' }]]), () => 0);
    expect(t.map.data[0]).toBe(GROUND_IDS.indexOf('land:slime'));
    registerLands('land', null);
    expect(GROUND['land:slime']).toBeUndefined();
    expect(LIQUID['land:blood']).toBeUndefined();
    expect(GROUND_IDS.slice(0, before.length)).toEqual(before);
    expect(registerLands('land', parseLands({ grounds: { ooze: { name: 'Ooze', color: '#223344' } } }))).toEqual(['land:ooze']);
    expect(GROUND_IDS.indexOf('land:ooze')).toBe(before.length); // the freed number is used again
    registerLands('land', null);
  });

  it('tells a system what a figure stands on', () => {
    const s = new Store('gm');
    s.set('b:0,0,0', { i: 'grass' });
    s.set('b:1,0,0', { i: 'lava' });
    s.set('b:2,0,0', { i: 'water' });
    s.set('b:2,1,0', { i: 'water' });
    expect(standsOn(s, { x: 0, y: 1, z: 0 })).toEqual([]);
    expect(standsOn(s, { x: 1, y: 1, z: 0 })).toEqual(['hazard', 'hot']);
    expect(standsOn(s, { x: 2, y: 2, z: 0 })).toEqual(['wet', 'difficult', 'deep']);
    expect(standsOn(s, { x: 1, y: 1, z: 0, e: 2 })).toEqual([]); // flying over it
    expect(standsOn(s, { x: 5, y: 1, z: 5 })).toEqual([]);
  });
});

describe('land under a liquid', () => {
  const put = (s: Store) => (k: string, v: unknown) => { s.set(k, v); };
  it('lowers and raises the bed and leaves the surface where it is', () => {
    const s = new Store('gm');
    for (let y = 0; y < 3; y++) s.set(`b:0,${y},0`, { i: 'sand' });
    s.set('b:0,3,0', { i: 'water' });
    expect(poolBed(s, 0, 0)).toEqual({ top: 3, low: 3, id: 'water', bed: 'sand' });
    expect(sculpt(s, 0, 0, 1, put(s))).toBe(false); // already as shallow as it goes: Raise never dries a pool
    expect(sculpt(s, 0, 0, -1, put(s))).toBe(true);
    expect(sculpt(s, 0, 0, -1, put(s))).toBe(true);
    expect(poolBed(s, 0, 0)).toEqual({ top: 3, low: 1, id: 'water', bed: 'sand' });
    expect(sculpt(s, 0, 0, -1, put(s))).toBe(false); // the table keeps its last layer of ground
    expect(sculpt(s, 0, 0, 1, put(s))).toBe(true);
    expect(poolBed(s, 0, 0)).toEqual({ top: 3, low: 2, id: 'water', bed: 'sand' });
    expect(columnTop(s, 0, 0)).toEqual({ y: 3, id: 'water' });
    levelTo(s, 0, 0, 0, put(s)); // Flatten leaves a pool be
    expect(poolBed(s, 0, 0)?.low).toBe(2);
  });
  it('gives a pool poured straight onto the table a bed of its own when it is raised', () => {
    const s = new Store('gm');
    s.set('b:0,0,0', { i: 'lava' });
    s.set('b:0,1,0', { i: 'lava' });
    expect(poolBed(s, 0, 0)).toEqual({ top: 1, low: 0, id: 'lava', bed: null });
    expect(sculpt(s, 0, 0, -1, put(s))).toBe(false);
    expect(sculpt(s, 0, 0, 1, put(s))).toBe(true);
    expect(s.get('b:0,0,0')).toEqual({ i: LIQUID.lava.bed });
  });
});

describe('terrain', () => {
  const cols = (cells: [number, number, number, string][]) => new Map<string, Column>(cells.map(([x, y, z, id]) => [`${x},${z}`, { y, id }]));
  const heights = (t: ReturnType<typeof buildTerrain>, x: number, z: number) => {
    const p = t.geometry.getAttribute('position'), out: number[] = [];
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i) - x) < 1e-6 && Math.abs(p.getZ(i) - z) < 1e-6) out.push(p.getY(i));
    return out;
  };

  it('draws level ground as two triangles a cell, with nothing marked as a bank', () => {
    const t = buildTerrain(cols([[0, 0, 0, 'grass'], [1, 0, 0, 'grass'], [0, 0, 1, 'grass'], [1, 0, 1, 'grass']]), () => 0);
    expect(t.sloped.size).toBe(0);
    expect(t.side.filter((s) => !s).length).toBe(8);
  });

  it('turns a step into a bank that meets halfway, and keeps a level pad under each cell', () => {
    const t = buildTerrain(cols([[0, 0, 0, 'grass'], [1, 1, 0, 'grass']]), () => 0);
    expect(t.sloped).toEqual(new Set(['0,0', '1,0']));
    expect(heights(t, 1, 0.3)).toEqual([1.5]); // the shared edge, one vertex, between 1 and 2
    expect(heights(t, 0.3, 0.3)).toEqual([1]); // the low cell's pad
    expect(heights(t, 1.7, 0.7)).toEqual([2]); // the high cell's pad
    const up = heights(t, 0.85, 0.3)[0]; // the bank eases out of the pad: gentler there than further up
    expect(up - 1).toBeGreaterThan(0);
    expect(up - 1).toBeLessThan(1.5 - up);
  });

  it('lets a drop of two levels or more stand as a cliff, owned by the cell above', () => {
    const t = buildTerrain(cols([[0, 0, 0, 'grass'], [1, 3, 0, 'grass']]), () => 0);
    const at = heights(t, 1, 0.3), top = Math.max(...at), foot = Math.min(...at);
    expect(top).toBeGreaterThan(3.7); // the brow only rounds off
    expect(top).toBeLessThan(4);
    expect(foot).toBeLessThan(1.3); // and the foot only gathers a little scree
    // (Both cells also have cut faces down to the bare table: the cliff is what reaches above the low cell.)
    const p = t.geometry.getAttribute('position'), idx = t.geometry.getIndex()!;
    const faces = t.cells.filter((_, i) => t.side[i] && [0, 1, 2].some((j) => p.getY(idx.getX(i * 3 + j)) > 1.5));
    expect(faces.length).toBeGreaterThan(0);
    expect(faces.every((c) => c.join() === '1,3,0')).toBe(true);
    expect(heights(t, 0.3, 0.3)).toEqual([1]);
    expect(heights(t, 1.7, 0.7)).toEqual([4]);
  });

  it('hands the shader a map of the grounds: which each cell is and how high, and nothing for what is not ground', () => {
    const { map, geometry } = buildTerrain(cols([[2, 0, 5, 'grass'], [3, 2, 5, 'ice'], [3, 0, 6, 'wood']]), () => 0);
    expect([map.x0, map.z0, map.w, map.h]).toEqual([2, 5, 2, 2]);
    const at = (x: number, z: number) => [...map.data.slice(((z - map.z0) * map.w + x - map.x0) * 4, ((z - map.z0) * map.w + x - map.x0) * 4 + 2)];
    expect(at(2, 5)).toEqual([GROUND_IDS.indexOf('grass'), 1]);
    expect(at(3, 5)).toEqual([GROUND_IDS.indexOf('ice'), 3]);
    expect(at(3, 6)[0]).toBe(255); // a floor
    expect(at(2, 6)[0]).toBe(255); // bare table
    expect(GROUND_IDS.length).toBeLessThanOrEqual(MAX_GROUNDS);
    // What the lie of the land lays over the ground: nothing on a level pad, everything on a face.
    const over = geometry.getAttribute('over'), p = geometry.getAttribute('position');
    expect(over.count).toBe(p.count);
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i) - 2.5) < 0.19 && Math.abs(p.getZ(i) - 5.5) < 0.19) expect(over.getW(i)).toBe(0);
    expect(Math.max(...(over.array as Float32Array).filter((_, i) => i % 4 === 3))).toBe(1);
  });

  it('carries the ground on under a liquid as its bed, and lays the liquid over it as one sheet', () => {
    // A pool two cells long in a hollow: shallow at one end, a level deeper at the other, grass all round at level 3.
    const cells: [number, number, number, string][] = [];
    for (let x = 0; x < 4; x++) for (let z = 0; z < 3; z++) cells.push([x, 2, z, 'grass']);
    const land = cols(cells);
    land.set('1,1', { y: 2, id: 'water', under: { y: 1, id: 'sand' } });
    land.set('2,1', { y: 2, id: 'water', under: { y: 0, id: 'sand' } });
    const t = buildTerrain(land, () => 0);
    expect(heights(t, 1.3, 1.3)).toEqual([2]); // the bed, on its level pad
    expect(heights(t, 2.7, 1.7)).toEqual([1]);
    expect(t.height(1, 1, 10, 10)).toBe(2);
    expect(t.height(0, 1, 10, 10)).toBe(3);
    const at = (x: number, z: number) => t.map.data[((z - t.map.z0) * t.map.w + x - t.map.x0) * 4];
    expect(at(1, 1)).toBe(GROUND_IDS.indexOf('sand')); // the shader is told what the bed is made of
    // ...and how far over the bed the water's surface stands, in sixteenths, so it can wet the ground up to there; dry land has none.
    const sea = (x: number, z: number) => t.map.data[((z - t.map.z0) * t.map.w + x - t.map.x0) * 4 + 2];
    expect(sea(1, 1)).toBe(Math.round((1 - LIQUID.water.low) * 16));
    expect(sea(2, 1)).toBe(Math.round((2 - LIQUID.water.low) * 16));
    // Dry land beside the water is told how far it stands over it, so the shader can dampen it; land with none beside it is told nothing.
    const shore = (x: number, z: number) => t.map.data[((z - t.map.z0) * t.map.w + x - t.map.x0) * 4 + 3];
    expect(sea(0, 1)).toBe(255);
    expect(shore(0, 1)).toBe(Math.round(LIQUID.water.low * 16));
    expect(shore(1, 1)).toBe(255);
    expect([sea(3, 1), shore(3, 1)]).toEqual([255, Math.round(LIQUID.water.low * 16)]);

    const pools = new Map([...land].filter(([, c]) => LIQUID[c.id]));
    const sheet = buildLiquid('water', pools, t.height, (x, z) => !land.has(`${x},${z}`))!;
    const p = sheet.geometry.getAttribute('position'), d = sheet.geometry.getAttribute('depth');
    const level = 3 - LIQUID.water.low;
    let deepest = 0, ashore = 0;
    for (let i = 0; i < p.count; i++) {
      expect(p.getY(i)).toBeCloseTo(level); // one level sheet
      deepest = Math.max(deepest, d.getX(i));
      if (d.getX(i) < 0) ashore++;
    }
    expect(deepest).toBeCloseTo(level - 1); // over the deep end's pad
    expect(ashore).toBeGreaterThan(0); // it reaches in under the banks, where the land hides it
    expect(sheet.cells.every((c) => c[1] === 2 && c[2] === 1 && (c[0] === 1 || c[0] === 2))).toBe(true);
    expect(buildLiquid('lava', pools, t.height, () => false)).toBeNull();
  });

  it('pours a liquid from a higher level into a lower one, and lights the table from lava', () => {
    const land = cols([]);
    land.set('0,0', { y: 3, id: 'lava', under: { y: 2, id: 'basalt' } });
    land.set('1,0', { y: 1, id: 'lava', under: { y: 0, id: 'basalt' } });
    const t = buildTerrain(land, () => 0), sheet = buildLiquid('lava', land, t.height, (x, z) => !land.has(`${x},${z}`))!;
    const p = sheet.geometry.getAttribute('position'), f = sheet.geometry.getAttribute('fall');
    const falling: number[] = [];
    for (let i = 0; i < p.count; i++) if (f.getX(i) === 1) falling.push(p.getY(i));
    expect(Math.max(...falling)).toBeCloseTo(4 - LIQUID.lava.low); // from the level above
    expect(Math.min(...falling)).toBeCloseTo(2 - LIQUID.lava.low); // down to the level below
    expect(sheet.lights.length).toBeGreaterThan(0);
  });

  it('builds the same land whatever order the columns come in', () => {
    const cells: [number, number, number, string][] = [[0, 0, 0, 'grass'], [1, 1, 0, 'sand'], [0, 3, 1, 'dirt'], [1, 0, 1, 'water'], [2, 1, 1, 'wood']];
    const sum = (t: ReturnType<typeof buildTerrain>) => [...(t.geometry.getAttribute('position').array as Float32Array)].map((n) => Math.round(n * 1000)).sort((a, b) => a - b).join();
    expect(sum(buildTerrain(cols(cells), () => 0))).toBe(sum(buildTerrain(cols([...cells].reverse()), () => 0)));
  });

  it('does not let floors lift the ground beside them, and closes the gap with a cut face', () => {
    const t = buildTerrain(cols([[0, 1, 0, 'grass'], [1, 0, 0, 'wood']]), () => 0);
    expect(t.sloped.size).toBe(0);
    expect(t.cells.every((c) => c.join() === '0,1,0')).toBe(true);
    expect(t.side.some(Boolean)).toBe(true);
  });
});

describe('themes', async () => {
  const { MAX_PIECES, activeTheme, atmo, loadThemes, moodEdits, parseReach, parseSun, parseTheme, setAtmo, themeLook } = await import('./theme');
  const known = { ...has, amb: (id: string) => id in SOUNDSCAPES, gen: (id: string) => id in THEMES };

  it('every theme file that ships names only pieces, sounds and generators that exist', async () => {
    const names = await file('public/themes/index.json') as string[], shipped = await loadThemes('public/themes', known, file);
    expect(shipped.map((t) => t.id)).toEqual(names);
    for (const t of shipped) {
      expect(t, t.id).toEqual(await file(`public/themes/${t.id}.json`)); // nothing dropped or clamped
      expect(t.pieces.props.length && t.pieces.minis.length && t.pieces.blocks.length, t.id).toBeTruthy();
      expect(t.mood.light && t.mood.grade && t.dice, `${t.id} has a look of its own`).toBeTruthy();
    }
    expect(new Set(shipped.map((t) => JSON.stringify([t.mood.light, t.mood.fog, t.mood.grade, t.dice]))).size).toBe(shipped.length);
  });

  it('offers what it can read and skips the rest', async () => {
    const files: Record<string, unknown> = { 'd/index.json': ['a', '../x', 'gone', 'bad', 7], 'd/a.json': { v: 1, id: 'a', name: 'A' }, 'd/bad.json': { v: 9, id: 'bad', name: 'B' } };
    const get = async (url: string) => { if (!(url in files)) throw new Error(url); return files[url]; };
    expect((await loadThemes('d', known, get)).map((t) => t.id)).toEqual(['a']);
    expect(await loadThemes('nowhere', known, get)).toEqual([]);
  });

  it('reads a theme somebody else wrote, keeping only what it understands', () => {
    const t = parseTheme({
      v: 1, id: 'ada:space', name: '  Space opera  ', icon: '🚀🚀🚀🚀🚀🚀', gen: 'asteroid', extra: { run: 'alert(1)' },
      mood: { sky: 'noon', season: 'winter', glow: 99, amb: 'lasers' },
      pieces: { blocks: ['stone', 'stone', 'moonrock', 7], props: Array(60).fill(0).map((_, i) => Object.keys(PROPS)[i % 40]), minis: 'knight' },
    }, known)!;
    expect(t).toMatchObject({ id: 'ada:space', name: 'Space opera', gen: '', mood: { sky: 'day', season: 'winter', glow: 2, amb: 'off' } });
    expect([...t.icon].length).toBe(4);
    expect(t.pieces.blocks).toEqual(['stone']);
    expect(t.pieces.props.length).toBe(MAX_PIECES);
    expect(new Set(t.pieces.props).size).toBe(MAX_PIECES);
    expect(t.pieces.minis).toEqual([]);
    expect('extra' in t).toBe(false);
  });

  it('a theme may bring its own soundscapes, effects and generators, and name them', async () => {
    const edge = { ...known, edge: (id: string) => id in EDGES };
    const t = parseTheme({
      v: 1, id: 'ada:deep', name: 'The deep', gen: 'trench', mood: { amb: 'abyss' },
      sounds: { scapes: { abyss: { name: 'Abyss', drones: [{ wave: 'sine', freq: 40, gain: 9 }] }, off: { name: 'No', drones: [{ wave: 'sine', freq: 40, gain: 0.1 }] }, junk: 7 }, effects: { ping: { voices: [{ kind: 'note', freq: 300, gain: 0.2, dur: 0.4 }] }, 'Bad Name': {} } },
      gens: [{ id: 'trench', name: 'Trench', icon: 'cave', algo: 'cave', palette: { ground: [['sand', 256]], rock: 'basalt', clutter: { rim: 'kelp', rubble: 'rock' } } }, { id: 'junk' }, 7],
    }, edge)!;
    expect(t.mood.amb).toBe('abyss');
    expect(t.gen).toBe('trench');
    expect(t.sounds).toEqual({ scapes: { abyss: { name: 'Abyss', drones: [{ wave: 'sine', freq: 40, gain: 0.5 }] } }, effects: { ping: { voices: [{ kind: 'note', freq: 300, gain: 0.2, dur: 0.4 }] } } });
    expect(t.gens).toEqual([{ id: 'trench', name: 'Trench', icon: 'cave', algo: 'cave', sliders: ['Size', 'Density', 'Detail'], palette: { ground: [['sand', 256]], rock: 'basalt', clutter: { rubble: 'rock' } }, rooms: [] }]);
    expect(build({ theme: 'trench', seed: 3, size: 1, density: 2, detail: 3 }, t.gens![0]).edits.length).toBeGreaterThan(100);
    expect(parseTheme(JSON.parse(JSON.stringify(t)), edge)).toEqual(t); // it travels with the table and reads back the same
    // Names it does not bring and the app does not have are still dropped; a theme with nothing of its own has no such fields.
    const plain = parseTheme({ v: 1, id: 'x', name: 'X', gen: 'trench', mood: { amb: 'abyss' }, sounds: { scapes: {} }, gens: [] }, edge)!;
    expect(plain).toMatchObject({ gen: '', mood: { amb: 'off' } });
    expect('sounds' in plain || 'gens' in plain).toBe(false);
    // The examples that ship: the vampires bring a crypt to listen to, the pirates a ship's bell for a ping and the sea from the app's own.
    const shipped = Object.fromEntries((await loadThemes('public/themes', known, file)).map((q) => [q.id, q]));
    expect(shipped.vampire.mood.amb).toBe('crypt');
    expect(shipped.vampire.sounds?.scapes?.crypt.name).toContain('Crypt');
    expect(shipped.pirate.mood.amb).toBe('sea');
    expect(shipped.pirate.sounds?.effects?.ping.voices.length).toBe(2);
  });

  it('refuses what is not a theme, or is from a format it does not know', () => {
    for (const bad of [null, 'pirate', 7, [], {}, { v: 2, id: 'x', name: 'X' }, { v: 1, id: 'Bad Id', name: 'X' }, { v: 1, id: 'x', name: '' }]) expect(parseTheme(bad, known)).toBeNull();
  });

  it('the table carries its whole theme, and a mood is four settings', () => {
    const t = activeTheme({ v: 1, id: 'ada:x', name: 'Mine', mood: { sky: 'night', season: 'winter', glow: 1.75, amb: 'rain' } }, known)!;
    expect(activeTheme(null, known)).toBeNull();
    expect(moodEdits(t)).toEqual([['sky', 'night'], ['season', 'winter'], ['glow', 1.75], ['amb', 'rain']]);
  });

  it('keeps a look only as far as it makes sense: colours as #rrggbb, numbers within bounds', () => {
    const base = { v: 1, id: 'x', name: 'X' };
    const t = parseTheme({
      ...base, dice: { body: '#AA0011', ink: 'red', rough: -3, metal: 9, run: 'x' },
      mood: {
        sky: 'night',
        light: { bg: '#0A0B0C', sun: 'url(x)', sunI: 1e9, hemi: '#12345', hemiI: -1, spill: 0.5, sheen: '1', extra: 1 },
        fog: { color: '#101820', near: 500, far: 3 },
        grade: { sat: 9, warmth: -9, contrast: 0.4, vignette: NaN },
      },
    }, known)!;
    expect(t.mood.light).toEqual({ bg: '#0a0b0c', sunI: 8, hemiI: 0, spill: 0.5 });
    expect(t.mood.fog).toEqual({ color: '#101820', near: 200, far: 201 });
    expect(t.mood.grade).toEqual({ sat: 1.5, warmth: -1, contrast: 0.4 });
    expect(t.dice).toEqual({ body: '#aa0011', rough: 0, metal: 1 });
    // Nothing usable is the same as nothing given: the keys are not there at all.
    const plain = parseTheme({ ...base, dice: 7, mood: { light: { sun: 'blue' }, fog: { color: '#000000', near: 5 }, grade: [] } }, known)!;
    expect(['light', 'fog', 'grade'].some((k) => k in plain.mood) || 'dice' in plain).toBe(false);
  });

  it('a theme lights its own sky; under another only its grade and dice stay', () => {
    const t = parseTheme({ v: 1, id: 'x', name: 'X', dice: { ink: '#ffffff' }, mood: { sky: 'night', light: { sunI: 1 }, fog: { near: 10, far: 50 }, grade: { sat: 0.5 } } }, known)!;
    expect(themeLook(t, 'night')).toEqual({ light: { sunI: 1 }, fog: { near: 10, far: 50 }, grade: { sat: 0.5 }, dice: { ink: '#ffffff' } });
    expect(themeLook(t, 'day')).toEqual({ grade: { sat: 0.5 }, dice: { ink: '#ffffff' } });
    expect(themeLook(null, 'day')).toEqual({});
    expect(themeLook(parseTheme({ v: 1, id: 'x', name: 'X' }, known), 'day')).toEqual({});
  });

  it('keeps pieces from a pack this device has not got, and shelves them when it arrives', () => {
    const raw = { v: 1, id: 'x', name: 'X', pieces: { blocks: ['stone', 'ada:moonrock'], props: ['tree', 'ada:lamp', 'nonsense', 'Ada:Lamp', 'a:b:c'], minis: ['ada:robot'] } };
    const kept = { blocks: ['stone', 'ada:moonrock'], props: ['tree', 'ada:lamp'], minis: ['ada:robot'] };
    expect(parseTheme(raw, known)!.pieces).toEqual(kept);
    expect(activeTheme(raw, known)!.pieces).toEqual({ blocks: ['stone'], props: ['tree'], minis: [] });
    registerPack('ada', { props: { lamp: { name: 'Lamp', icon: '💡', mesh: { geometry: new THREE.BufferGeometry(), material: new THREE.MeshBasicMaterial() } } } });
    expect(activeTheme(raw, known)!.pieces).toEqual({ blocks: ['stone'], props: ['tree', 'ada:lamp'], minis: [] });
    expect(activeTheme(parseTheme(raw, known), known)!.pieces.props).toEqual(['tree', 'ada:lamp']); // what the table carries is the whole list
    unregisterPack('ada');
  });

  it('reads how far off the GM put the world, as a whole percent', () => {
    expect([parseReach(null), parseReach('far'), parseReach(Infinity)]).toEqual([100, 100, 100]);
    expect([parseReach(10), parseReach(999), parseReach(147.6)]).toEqual([50, 300, 148]);
  });

  it('reads the sun a GM moved, and lets the sky have what is left out', () => {
    expect(parseSun(null)).toBeNull();
    expect(parseSun({})).toBeNull();
    expect(parseSun({ r: 'east', u: 40 })).toBeNull();
    expect(parseSun({ r: 90 })).toBeNull(); // a direction is round and height together
    expect(parseSun({ r: -30.4, u: 99, i: 350 })).toEqual({ r: 330, u: 85, i: 200 });
    expect(parseSun({ r: 400, u: 2 })).toEqual({ r: 40, u: 10 });
    expect(parseSun({ i: 55.6 })).toEqual({ i: 56 });
    const s = new Store('gm');
    setAtmo(s, 'sun', { r: 10, u: 30 });
    s.set('bd:crypt', { n: 'Crypt' });
    s.setBoard('crypt');
    expect(parseSun(atmo(s, 'sun', null))).toBeNull(); // each board has its own sun
    s.setBoard('');
    expect(parseSun(atmo(s, 'sun', null))).toEqual({ r: 10, u: 30 });
    setAtmo(s, 'sun', null);
    expect(parseSun(atmo(s, 'sun', null))).toBeNull();
  });

  it('gives every board its own atmosphere, over the table\'s as the default', () => {
    const s = new Store('gm');
    s.set('set:sky', 'dusk'); // what a table from before boards had atmospheres holds
    s.set('set:theme', { v: 1, id: 'old', name: 'Old' });
    s.set('bd:crypt', { n: 'Crypt' });
    expect([atmo(s, 'sky', 'day'), atmo(s, 'season', 'summer'), atmo(s, 'glow', 1)]).toEqual(['dusk', 'summer', 1]);
    s.setBoard('crypt');
    expect(atmo(s, 'sky', 'day')).toBe('dusk'); // a board nobody has dressed looks like the table
    setAtmo(s, 'sky', 'night');
    setAtmo(s, 'glow', 0);
    setAtmo(s, 'theme', { v: 1, id: 'vampire', name: 'Vampires' });
    expect([atmo(s, 'sky', 'day'), atmo(s, 'glow', 1), activeTheme(atmo(s, 'theme', null), known)?.id]).toEqual(['night', 0, 'vampire']);
    setAtmo(s, 'theme', null); // letting go of the board's theme does not bring the table's back
    expect(activeTheme(atmo(s, 'theme', null), known)).toBeNull();
    s.setBoard('');
    expect([atmo(s, 'sky', 'day'), atmo(s, 'glow', 1), activeTheme(atmo(s, 'theme', null), known)?.id]).toEqual(['dusk', 1, 'old']);
    setAtmo(s, 'sky', 'day');
    expect([s.get('at:sky'), s.get('set:sky'), s.entries.get('@crypt/at:sky')?.v, s.entries.has('@crypt/set:sky')]).toEqual(['day', 'dusk', 'night', false]);
    // Another board's atmosphere changing is not this board's news.
    const seen: string[] = [];
    s.onChange = (k) => seen.push(k);
    s.merge(['@crypt/at:sky', 'dusk', Date.now() + 1e6, 'zz']);
    s.merge(['at:season', 'winter', Date.now() + 1e6, 'zz']);
    expect(seen).toEqual(['at:season']);
  });
});

describe('sound recipes', () => {
  const first = ['rain', 'wind', 'fire', 'cave', 'calm', 'battle'];

  it('every recipe that ships is read whole: the six first soundscapes, the sea, and the effects', async () => {
    const names = await file('public/sounds/index.json') as string[];
    expect(names).toEqual([...first, 'sea']);
    expect(Object.keys(SOUNDSCAPES)).toEqual(['off', ...names]);
    for (const id of names) {
      const raw = await file(`public/sounds/${id}.json`);
      expect(parseRecipe(raw), id).toEqual(raw); // nothing dropped or clamped
      expect(SOUNDSCAPES[id]).toBe((raw as Scape).name);
    }
    expect(first.map((id) => SOUNDSCAPES[id].replace(/^[^\p{L}]+/u, ''))).toEqual(['Rain', 'Wind', 'Campfire', 'Cave', 'Calm', 'Battle']);
    const effects = await file('public/sounds/effects.json') as Record<string, unknown>;
    expect(Object.keys(effects)).toEqual(['clack', 'thud', 'ping', 'emote', 'emote:attack', 'emote:hurt', 'emote:cheer', 'emote:think']);
    for (const [name, raw] of Object.entries(effects)) expect(parseEffect(raw), name).toEqual(raw);
    expect(parseSounds({ effects }, 0, 64)).toEqual({ effects });
  });

  it('the first soundscapes keep the numbers they had as code', async () => {
    const r = Object.fromEntries(await Promise.all(first.map(async (id) => [id, await file(`public/sounds/${id}.json`) as Scape]))) as Record<string, Scape>;
    expect(r.rain.layers).toEqual([{ filters: [{ type: 'highpass', freq: 600 }, { type: 'lowpass', freq: 7000 }], gain: 0.22 }, { filters: [{ type: 'lowpass', freq: 260 }], gain: 0.3 }]);
    expect(r.wind.layers).toEqual([{ filters: [{ type: 'bandpass', freq: 420, q: 1.4 }], gain: 0.4, mod: { every: 900, freq: [260, 260 + 700], gain: [0.2, 0.2 + 0.45] } }]);
    expect(r.fire.layers).toEqual([{ filters: [{ type: 'lowpass', freq: 320 }], gain: 0.4 }]);
    expect(r.fire.patterns).toEqual([{ every: 110, voices: [{ kind: 'burst', freq: [1400, 1400 + 2500], gain: [0.05, 0.19], dur: [0.03, 0.08], p: 0.45 }] }]);
    expect(r.cave.drones).toEqual([{ wave: 'sine', freq: 55, gain: 0.12 }]);
    expect(r.cave.layers).toEqual([{ filters: [{ type: 'bandpass', freq: 180, q: 2 }], gain: 0.12 }]);
    expect(r.cave.patterns![0]).toEqual({ every: 700, voices: [{ kind: 'note', wave: 'sine', freq: [900, 1800], gain: 0.12, dur: 0.16, attack: 0.005, glide: 0.6, p: 0.4, echo: true }] });
    expect(r.calm.drones).toEqual([{ wave: 'sine', freq: 110, gain: 0.06 }]);
    expect(r.calm.patterns![0].every).toBe(1900);
    expect(r.calm.patterns![0].voices.map((v) => [v.wave, v.freq, v.gain, v.dur, v.attack, v.scale?.join(), v.p, v.lp, v.echo])).toEqual([['triangle', 220, 0.11, 3.2, 0.5, '0,2,4,7,9,12,14,16', undefined, 1400, true], ['sine', 110, 0.09, 4, 0.8, '0,2,4,7,9', 0.4, 1400, true]]);
    expect(r.battle.drones).toEqual([{ wave: 'sawtooth', freq: 73.4, gain: 0.07, lp: 260 }]);
    expect(r.battle.patterns![0].every).toBe(210);
    expect(r.battle.patterns![0].voices.map((v) => [v.kind, v.wave, v.freq, v.gain, v.dur, v.attack, v.glideTo, v.on!.join(''), v.p, v.lp, v.scale?.join()])).toEqual([
      ['note', 'sine', 130, 0.55, 0.16, 0.004, 42, '10010100', undefined, undefined, undefined],
      ['burst', undefined, 1800, 0.18, 0.09, undefined, undefined, '00100010', undefined, undefined, undefined],
      ['note', 'square', 146.8, 0.045, 0.14, undefined, undefined, '10', 0.45, 1000, '0,3,5,7,10,12'],
    ]);
    for (const s of Object.values(r)) expect(s.echo ?? s.file).toBeUndefined(); // the echo they always had
  });

  it('a hostile recipe can be neither deafening nor a burden', () => {
    const voice = { kind: 'note', wave: 'laser', freq: 1e9, gain: 50, dur: 1e6, attack: -3, glide: 1e9, glideTo: 0, scale: Array(99).fill(700), p: 7, on: Array(999).fill(1), lp: 1, echo: 'yes', at: 5, vel: 9 };
    const r = parseRecipe({
      name: 'N'.repeat(99), evil: 'alert(1)',
      layers: Array(50).fill({ filters: [...Array(9).fill({ type: 'lowpass', freq: 1e9, q: 1e9 }), { type: 'peaking', freq: 100 }], gain: 1e9, mod: { every: 0, freq: [1e9, -5], gain: [9, 9] } }),
      drones: [...Array(50).fill({ wave: 'sine', freq: 1e9, gain: 1e9, lp: 1e9 }), { wave: 'noise', freq: 100, gain: 0.1 }],
      patterns: [{ every: 0, voices: Array(50).fill(voice) }, ...Array(50).fill({ every: 500, voices: [voice] })],
      echo: { time: 99, feedback: 99, mix: 99 }, file: 7, loop: true, gain: 9,
    })!;
    expect(r.name.length).toBe(24);
    expect('evil' in r).toBe(false);
    expect(r.layers!.length).toBe(SOUND_LIMITS.layers);
    expect(r.layers![0].filters).toEqual(Array(SOUND_LIMITS.filters).fill({ type: 'lowpass', freq: 12000, q: 8 }));
    expect(r.layers![0]).toMatchObject({ gain: 1, mod: { every: 200, freq: [20, 12000], gain: [1, 1] } });
    expect(r.drones).toEqual(Array(SOUND_LIMITS.drones).fill({ wave: 'sine', freq: 2000, gain: 0.5, lp: 12000 }));
    // Timers: the layers' drifting and the patterns share one small budget; a pattern too busy for a phone is left out whole.
    const timers = r.layers!.filter((l) => l.mod).length + r.patterns!.length;
    expect(timers).toBe(SOUND_LIMITS.timers);
    expect(r.patterns!.every((p) => p.every === 500 && p.voices.length === 1)).toBe(true);
    expect(r.patterns![0].voices[0]).toEqual({ kind: 'note', freq: 12000, gain: 1, dur: 8, attack: 0.001, glide: 20, glideTo: 20, scale: Array(SOUND_LIMITS.scale).fill(48), p: 1, on: Array(SOUND_LIMITS.steps).fill(1), lp: 50 });
    expect(r.echo).toEqual({ time: 1, feedback: 0.7, mix: 1 });
    expect('file' in r || 'loop' in r || 'gain' in r).toBe(false);
    const burst = { kind: 'burst', freq: 900, gain: 1, dur: 0.01 };
    expect(parseRecipe({ name: 'Busy', patterns: Array(6).fill({ every: 60, voices: Array(6).fill(burst) }) })).toBeNull(); // 100 sounds a second each: none is kept, and nothing is left to play
    const rate = (s: Scape) => (s.patterns ?? []).reduce((n, p) => n + p.voices.length * 1000 / p.every, 0);
    expect(rate(parseRecipe({ name: 'Brisk', patterns: Array(6).fill({ every: 100, voices: [burst, burst] }) })!)).toBe(SOUND_LIMITS.perSecond);
    // An effect: a few short sounds, soon.
    const fx = parseEffect({ voices: Array(50).fill(voice) })!;
    expect(fx.voices.length).toBe(SOUND_LIMITS.voices);
    expect(fx.voices[0]).toEqual({ kind: 'note', freq: 12000, gain: 1, dur: 3, attack: 0.001, glide: 20, glideTo: 20, scale: Array(SOUND_LIMITS.scale).fill(48), at: 5, vel: 1 });
    const drone = { name: 'S', drones: [{ wave: 'sine', freq: 50, gain: 0.1 }] };
    for (const bad of [null, 7, 'rain', [], {}, { name: 'Empty' }, { ...drone, name: '' }, { name: 'X', layers: 'loud' }, { name: 'X', patterns: [{ every: 100, voices: [{ kind: 'scream', freq: 1, gain: 1, dur: 1 }] }] }]) expect(parseRecipe(bad)).toBeNull();
    for (const bad of [null, {}, { voices: [] }, { voices: [{ kind: 'note' }] }]) expect(parseEffect(bad)).toBeNull();
    expect(parseSounds({ scapes: { a: drone, 'B!': drone, off: drone }, effects: 7 })).toEqual({ scapes: { a: drone } });
    expect(Object.keys(parseSounds({ scapes: Object.fromEntries(Array(9).fill(0).map((_, i) => [`s${i}`, drone])) })!.scapes!)).toEqual(['s0', 's1', 's2', 's3']);
    expect(parseSounds(null)).toBeUndefined();
  });

  it('a soundscape may be a recording: kept as a reference, for whoever can fetch it', () => {
    expect(parseRecipe({ name: 'Shanty', file: 'blob:abc123', loop: false, gain: 4 })).toEqual({ name: 'Shanty', file: 'blob:abc123', loop: false, gain: 1 });
    expect(parseRecipe({ name: 'Shanty', file: 'x'.repeat(999) })).toBeNull();
    expect(parseRecipe({ name: 'Both', file: 'ref', drones: [{ wave: 'sine', freq: 50, gain: 0.1 }] })).toEqual({ name: 'Both', file: 'ref', drones: [{ wave: 'sine', freq: 50, gain: 0.1 }] });
  });

  it('knows a soundscape once its recipe has loaded, and a theme\'s own while the theme is on', () => {
    const sound = new Sound();
    expect(['off', 'rain', 'sea'].every((id) => sound.knows(id))).toBe(true);
    expect('crypt' in SOUNDSCAPES || sound.knows('crypt')).toBe(false);
    sound.theme({ scapes: { crypt: parseRecipe({ name: 'Crypt', drones: [{ wave: 'sine', freq: 49, gain: 0.1 }] })! } });
    expect(sound.knows('crypt')).toBe(true);
    sound.scape('crypt'); // nothing to play it on here: it stays silent, without complaint
    expect(sound.playing).toBe('off');
    expect(sound.effect('ping')).toBe(true);
    expect(sound.effect('nonesuch')).toBe(false);
    sound.theme(null);
    expect(sound.knows('crypt')).toBe(false);
  });
});

describe('library lists and search (ui/library.ts)', () => {
  it('keeps the most recent pieces first, once each, and only so many', () => {
    let list: readonly string[] = [];
    for (const k of ['p_tree', 'p_rock', 'p_tree', 'p_bush']) list = pushRecent(list, k);
    expect(list).toEqual(['p_bush', 'p_tree', 'p_rock']);
    expect(pushRecent(list, 'p_bush')).toBe(list); // nothing changed: nothing to save or redraw
    expect(pushRecent(list, '')).toBe(list);
    for (let i = 0; i < 20; i++) list = pushRecent(list, `p_ada:piece${i}`);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toBe('p_ada:piece19');
  });

  it('pins and unpins favourites, keeping their order', () => {
    let favs = toggleFav(toggleFav([], 'm_knight'), 'p_ada:crate');
    expect(favs).toEqual(['m_knight', 'p_ada:crate']);
    favs = toggleFav(favs, 'm_knight');
    expect(favs).toEqual(['p_ada:crate']);
    expect(toggleFav(favs, '')).toBe(favs);
  });

  it('reads saved lists defensively', () => {
    expect(parseLists('{"things":["p_tree","p_tree",7,null,"x"],"bad":"no","figures":[]}', 8)).toEqual({ things: ['p_tree'] });
    expect(parseLists('{"things":["p_a1","p_a2","p_a3"]}', 2)).toEqual({ things: ['p_a1', 'p_a2'] });
    for (const junk of [null, '', 'not json', '[1,2]', '"text"', '7']) expect(parseLists(junk, 8)).toEqual({});
  });

  it('finds pieces by name: every word typed, any case, accents or punctuation aside', () => {
    expect(matchScore('Dead tree', 'tree dead')).toBeGreaterThan(0);
    expect(matchScore('Dead tree', 'dead-TREE')).toBeGreaterThan(0);
    expect(matchScore('Château', 'chateau')).toBeGreaterThan(0);
    expect(matchScore('Dead tree', 'tree oak')).toBe(0);
    expect(matchScore('', 'x')).toBe(0);
    expect(fold('  Giant—Mushroom! ')).toBe('giant mushroom');
  });

  it('puts the best matches first and keeps shelf order among equals', () => {
    const names = ['Tree', 'Dead tree', 'Stump', 'Street lamp', 'Treasure', 'Bar stool'];
    const items = names.map((name) => ({ name }));
    expect(searchPieces(items, 'tre').map((p) => p.name)).toEqual(['Tree', 'Treasure', 'Dead tree', 'Street lamp']);
    expect(searchPieces(items, 'st').map((p) => p.name)).toEqual(['Stump', 'Street lamp', 'Bar stool']);
    expect(searchPieces(items, '  ')).toEqual(items);
    expect(searchPieces(items, 'zzz')).toEqual([]);
  });
});

describe('the stylesheet', () => {
  it('closes every block it opens (a lost brace once made whole pages desktop-only)', async () => {
    const css = (await readFile('src/style.css', 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0, low = 0;
    for (const ch of css) { if (ch === '{') depth++; else if (ch === '}') low = Math.min(low, --depth); }
    expect([depth, low]).toEqual([0, 0]);
  });
});
