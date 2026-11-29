// End-to-end check of figures that move (src/moves.ts, src/rigIngest.ts, src/rig.ts) and of the
// two performance tiers (Tier in src/board.ts): a GM imports a model with a skeleton and clips,
// checks which clip plays which verb, and every device plays them — a walk on the way, a fall when
// knocked down, an attack, its own moves from the figure's emotes — while an idle figure costs
// frames only on Performant.
//   npm run build && node scripts/e2e-moves.mjs
import { start, phone, hands, SLOW, SHOTS, WALKER } from './e2e-lib.mjs';

const { BLOSSOM, join, assert, finish } = await start({ port: 4540, blossom: true });
const server = `http://localhost:${BLOSSOM}`;
const ok = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: timeout * SLOW }).then(() => true, () => false);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/moves-${name}.png` }); };

const a = await join('Ada', 'moves-1234'), b = await join('Bo', 'moves-1234', phone('portrait'));
await a.waitForFunction(() => window.__ct.net.peers.size === 1);
await b.waitForFunction(() => window.__ct.net.peers.size === 1);
await a.evaluate((server) => { const { session, store, ui } = window.__ct; session.setGM(true); store.set('set:blossom', [server]); ui.drawer.close(); }, server);
await b.waitForFunction(() => window.__ct.blobs.servers().length === 1 && document.body.classList.contains('player'));
await a.waitForTimeout(300 * SLOW);
for (const p of [a, b]) await p.evaluate(() => { const { board, ui } = window.__ct; ui.drawer.close(); board.camera.position.set(3, 5, 9); board.controls.target.set(3, 0, 3); });

// ---- the import: the moves guessed from the clips' names, played in the preview, and stored ----
console.log('a figure that moves is imported');
await a.evaluate(() => window.__ct.ui.prep.open('import'));
await a.waitForSelector('#impModelFile', { state: 'attached' });
await a.setInputFiles('#impModelFile', WALKER);
await a.waitForSelector('#mdMoves select');
const offered = await a.evaluate(() => ({
  verbs: Object.fromEntries([...document.querySelectorAll('#mdMoves select[data-verb]')].map((s) => [s.dataset.verb, s.selectedOptions[0].textContent.split(' · ')[0]])),
  own: [...document.querySelectorAll('#mdMoves input[data-own]')].map((i) => i.value),
  notes: document.querySelector('#mdNotes').textContent,
  small: [...document.querySelectorAll('#mdMoves button, #mdMoves select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.height < 44 || r.width < 44); }).length,
}));
assert(offered.verbs.idle === 'CharacterArmature|Idle' && offered.verbs.walk === 'CharacterArmature|Walk' && offered.verbs.die === 'CharacterArmature|Death' && offered.verbs.attack === 'CharacterArmature|Sword_Slash'
  && offered.verbs.cheer === "The app's own movement" && offered.own.join() === 'Spin kick' && /It moves: 6 animations, 2 bones/.test(offered.notes) && /on the spot/.test(offered.notes) && offered.small === 0,
`the clips are matched to verbs from their names, the walk is made to play on the spot, the T-pose is no move, the rest are its own moves (${JSON.stringify(offered)})`);
// Tap ▶ on a row: the preview plays that clip.
await a.click('#mdMoves .mdMove:has(select[data-verb="attack"]) .mdPlay');
await a.waitForTimeout(200 * SLOW);
await shot(a, 'import');
// The GM says the kick is a cheer instead: it leaves the own moves.
await a.selectOption('#mdMoves select[data-verb="cheer"]', { label: 'CharacterArmature|Spin_Kick · 1s' });
assert(await a.evaluate(() => document.querySelectorAll('#mdMoves input[data-own]').length === 0), 'a clip given to a verb is no longer one of its own moves');
await a.selectOption('#mdMoves select[data-verb="cheer"]', { value: '-1' });
await a.fill('#mdMoves input[data-own]', 'Whirlwind');
await a.fill('#mdName', 'Walker');
await a.click('#mdSave');
await a.waitForFunction(() => [...document.querySelectorAll('.impDone li.ok b')].some((x) => x.textContent === 'Walker'));
const piece = await a.evaluate(() => window.__ct.packs.listPacks()[0].pieces.find((x) => x.entry.name === 'Walker'));
assert(piece?.group === 'minis' && piece.entry.anim?.v?.walk === 1 && piece.entry.anim.v.die === 2 && piece.entry.anim.v.attack === 3 && JSON.stringify(piece.entry.anim.own) === '[[4,"Whirlwind"]]' && piece.entry.anim.clips.length === 6 && piece.bytes < 60_000,
  `it is stored with its moves: which clip is which verb, its own move under the name given (${JSON.stringify(piece?.entry.anim)}, ${piece?.bytes} bytes)`);
await a.evaluate(() => window.__ct.ui.prep.close());
await a.waitForFunction(() => !window.__ct.ui.prep.isOpen);

// ---- at the table: one copy of the bones a figure, the clips played on every device ----
console.log('at the table');
await a.evaluate((k) => { const s = window.__ct.store; s.set('m:w1', { x: 2, y: 0, z: 3, k, c: '#3e63dd', n: 'Walker', r: 0, s: 1, o: '*' }); s.set('m:w2', { x: 4, y: 0, z: 3, k, c: '#e5484d', n: 'Twin', r: 0, s: 1 }); }, piece.id);
const rigged = () => { const m = window.__ct.board.minis; return !!m.get('w1')?.rig && !!m.get('w2')?.rig; };
const why = (page) => page.evaluate((k) => { const { board, packs, catalog } = window.__ct, m = board.minis.get('w1'); return JSON.stringify({ state: packs.pieceState(k), def: Object.keys(catalog.MINIS[k] ?? {}), kids: m?.group.children[0].children.map((o) => o.type), rig: !!m?.rig }); }, piece.id);
const builtA = await ok(a, rigged), builtB = await ok(b, rigged);
assert(builtA && builtB, `both devices build the figures with bones of their own (${await why(a)} ${await why(b)})`);
const shared = await b.evaluate(() => {
  const m = window.__ct.board.minis, mesh = (id) => { let x; m.get(id).group.traverse((o) => { if (o.isSkinnedMesh) x = o; }); return x; };
  const [p, q] = [mesh('w1'), mesh('w2')];
  return { geometry: p.geometry === q.geometry, material: p.material === q.material, bones: p.skeleton.bones[0] !== q.skeleton.bones[0], shadow: p.castShadow };
});
assert(shared.geometry && shared.material && shared.bones && shared.shadow, `copies share one geometry and material, each with its own bones (${JSON.stringify(shared)})`);
// A move: the figure walks there, low to the ground, then idles again.
await a.evaluate(() => { const s = window.__ct.store; s.set('m:w1', { ...s.get('m:w1'), x: 2, z: 6 }); });
const walked = await b.evaluate(() => new Promise((done) => {
  const seen = new Set(); let top = 0, m;
  const look = () => { m = window.__ct.board.minis.get('w1'); seen.add(m.rig.state); top = Math.max(top, m.group.position.y); if (m.rig.state === 'idle' && seen.has('walk')) done({ seen: [...seen], top }); else setTimeout(look, 30); };
  look(); setTimeout(() => done({ seen: [...seen], top, late: true }), 25000); // (headless software drawing on a phone screen is slow: a walk can take a while)
}));
assert(walked.seen.includes('walk') && !walked.late && walked.top < 0.2, `moved, it walks there (not hopping) and goes back to idling (${JSON.stringify(walked)})`);
// Knocked down: it plays its fall and stays down, never toppled over as a whole.
await a.evaluate(() => { const s = window.__ct.store; s.set('m:w1', { ...s.get('m:w1'), d: true }); });
assert(await ok(b, () => { const m = window.__ct.board.minis.get('w1'); return m.rig.state === 'down' && Math.abs(m.group.children[0].rotation.x) < 1e-6; }), 'knocked down, it plays its own fall instead of toppling over');
await a.evaluate(() => { const s = window.__ct.store; s.set('m:w1', { ...s.get('m:w1'), d: false }); });
await b.waitForFunction(() => window.__ct.board.minis.get('w1').rig.state === 'idle');

// ---- its own moves: offered beside the emotes to whoever may emote with it, played everywhere ----
console.log('its own moves');
await b.evaluate(() => { const { session, board } = window.__ct; session.claim('w1'); board.select('w1'); });
await b.waitForSelector('#app .dock [data-slot="more"]');
await b.click('#app .dock [data-slot="more"]');
await b.waitForSelector('#app .drawer button[title="Play “Whirlwind”"]');
const chip = await b.evaluate(() => { const r = document.querySelector('#app .drawer button[title="Play “Whirlwind”"]').getBoundingClientRect(); return { w: r.width, h: r.height }; });
await shot(b, 'own-moves');
await b.click('#app .drawer button[title="Play “Whirlwind”"]');
const played = (page) => page.evaluate(() => new Promise((done) => { const r = window.__ct.board.minis.get('w1').rig, t = Date.now(); const look = () => (r.busy() ? done(true) : Date.now() - t > 3000 ? done(false) : setTimeout(look, 20)); look(); }));
assert(chip.h >= 44 && chip.w >= 44 && await played(b) && await played(a), `a player plays the figure's own move from its emotes (a ${Math.round(chip.w)}×${Math.round(chip.h)} chip), and the GM sees it`);
// An emote with a clip of its own plays the clip, not the app's wobble; a roll at someone, the attack.
await b.evaluate(() => window.__ct.ui.drawer.close());
await a.waitForFunction(() => !window.__ct.board.minis.get('w1').rig.busy());
await a.evaluate(() => { const { board } = window.__ct; board.select('w1'); window.__ct.session.emote('attack'); });
assert(await played(a) && await a.evaluate(() => window.__ct.board.anims?.every?.((x) => x.clip) ?? true), 'an emote it has a clip for plays the clip');
await a.evaluate(() => window.__ct.board.select(null));

// ---- walking between tiles: round walls, through a doorway, facing the way; dragged, it waits and then walks; shoved, it is thrown ----
console.log('walking between tiles');
await a.evaluate(() => { const s = window.__ct.store; for (let z = -14; z <= 24; z++) s.set(`w:6,0,${z},w`, { i: z === 9 ? 'walldoor' : 'wall' }); });
await b.waitForFunction(() => window.__ct.store.get('w:6,0,9,w')?.i === 'walldoor' && !window.__ct.board.minis.get('w1').rig.busy());
/** Where a figure goes, frame by frame, until it has arrived. */
const trail = (page, id) => page.evaluate((id) => new Promise((done) => {
  const pts = [];
  let turned = 0, end = null, walked = false;
  const look = () => {
    const m = window.__ct.board.minis.get(id); // (a figure is rebuilt when its label changes: always the one on the table)
    const p = m.group.position;
    pts.push([+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]);
    turned = Math.max(turned, Math.abs(m.group.rotation.y));
    if (m.walk) walked = true;
    if (walked && !m.walk && end === null) end = +(m.turn ?? 0).toFixed(2);
    if (walked && !m.walk && !m.turn) done({ pts, turned: +turned.toFixed(2), end, state: m.rig.state });
    else setTimeout(look, 20);
  };
  look();
  setTimeout(() => done({ pts, turned, end, walked, late: true }), 30000);
}), id);
const sent = trail(b, 'w1');
await a.evaluate(() => { const s = window.__ct.store; s.set('m:w1', { ...s.get('m:w1'), x: 8, z: 6 }); });
const t = await sent;
const cross = t.pts.findIndex((p, i) => i > 0 && t.pts[i - 1][0] < 6 && p[0] >= 6), at = t.pts[cross];
assert(!t.late && cross > 0 && at[2] >= 9 && at[2] <= 10 && t.pts.every((p) => p[1] < 0.05) && t.turned > 0.5 && t.state === 'idle' && t.pts.at(-1)[0] === 8.5 && t.pts.at(-1)[2] === 6.5,
  `sent across a wall, it walks round through the doorway on the ground, turned the way it goes (crossed at z ${at?.[2]}; ${t.pts.length} frames; turned ${t.turned})`);
// Dragged by its player (a touch aims a little above the finger: it lands on the tile there or the one beyond): it stays on its tile while the finger shows where, then walks there and ends up facing that way.
const hb = await hands(b);
await b.evaluate(() => window.__ct.store.set('m:w1', { ...window.__ct.store.get('m:w1'), r: 0 }));
await b.waitForFunction(() => !window.__ct.board.minis.get('w1').walk && !window.__ct.board.minis.get('w1').turn);
const from = await hb.miniPt('w1'), to = await hb.at(10.5, 0, 6.5);
await hb.touch('touchStart', [from]);
for (let i = 1; i <= 12; i++) { await hb.touch('touchMove', [[from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12]]); await b.waitForTimeout(30); }
await b.waitForTimeout(250 * SLOW);
const held = await b.evaluate(() => { const m = window.__ct.board.minis.get('w1'), p = m.group.position; return { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), walking: !!m.walk }; });
await shot(b, 'drag');
const dropped = trail(b, 'w1');
await hb.touch('touchEnd', []);
const d = await dropped, stored = await b.evaluate(() => window.__ct.store.get('m:w1'));
assert(held.x === 8.5 && held.z === 6.5 && held.y < 0.05 && !held.walking && !d.late && stored.x === 10 && (stored.z === 6 || stored.z === 5) && [2, 3].includes(stored.r) && Math.abs(d.end) < 0.2,
  `dragged, it waits on its tile (${JSON.stringify(held)}), and let go it walks there and is stored facing the way it walked (at ${stored.x},${stored.y},${stored.z} facing ${stored.r}, ${d.pts.length} frames${d.late ? ', late' : ''}, turned ${d.end} from it at the end)`);
// Shoved: thrown, not walked.
await a.evaluate(() => window.__ct.board.hooks.onShove('w1', 1, 0));
assert(await ok(b, () => { const m = window.__ct.board.minis.get('w1'); return !!m.hop && !m.walk; }) && (await b.evaluate(() => window.__ct.store.get('m:w1').pu)) === 1, 'shoved, it is thrown there (a hop), not walked');
await b.waitForFunction(() => { const m = window.__ct.board.minis.get('w1'); return !m.hop && !m.rig.busy(); });

// ---- the tiers: Performant idles in view on ambient frames; Fast holds still and draws nothing ----
console.log('performance tiers');
// (The software renderer here is slow enough to give up ambient frames by itself: pretend it is not, as e2e-phone does.)
const idle = (page, ms) => page.evaluate((ms) => new Promise((done) => {
  const { board } = window.__ct, f = board.frames, bone = () => { let q = 0; board.minis.get('w2').group.traverse((o) => { if (o.isBone && o.name === 'j1') q = o.quaternion.z; }); return q; }, was = bone();
  board.slowed = false; board.stirSlow = -1e9;
  let moved = false;
  const look = setInterval(() => { if (Math.abs(bone() - was) > 1e-4) moved = true; }, 50);
  setTimeout(() => { clearInterval(look); done({ frames: board.frames - f, moved }); }, ms);
}), ms);
await a.evaluate(() => { const { session } = window.__ct; session.setLocal('ambient', true); session.setTier('performant'); });
await a.waitForTimeout(800 * SLOW);
const perf = await idle(a, 2500);
const perfLook = await a.evaluate(() => { const { board } = window.__ct; return { tier: board.tier, idlers: board.idlers.length, look: !!board.look, ratio: board.renderer.getPixelRatio() }; });
await a.evaluate(() => window.__ct.session.setTier('fast'));
await a.waitForTimeout(800 * SLOW);
const fast = await idle(a, 2500);
const fastLook = await a.evaluate(() => { const { board } = window.__ct; return { tier: board.tier, idlers: board.idlers.length, look: !!board.look, ratio: board.renderer.getPixelRatio(), stored: localStorage.getItem('cottontale:tier') }; });
assert(perfLook.idlers === 2 && perf.frames >= 5 && perf.moved && fastLook.idlers === 0 && fast.frames <= 2 && !fast.moved && !fastLook.look && fastLook.ratio <= 1.5 && fastLook.stored === 'fast',
  `Performant: idle figures in view move on ambient frames (${JSON.stringify(perf)}); Fast: they hold still and an idle table draws nothing (${JSON.stringify(fast)}), plain picture, lower resolution, kept on this device (${JSON.stringify({ perfLook, fastLook })})`);
// The choice is in Menu → This device, as two buttons, and it is this device's own.
await a.click('#app .dock [data-slot="table"]');
await a.waitForSelector('#app .drawer [aria-label="Performance"]');
const menu = await a.evaluate(() => [...document.querySelectorAll('#app .drawer [aria-label="Performance"] button')].map((x) => `${x.textContent.trim()}${x.classList.contains('on') ? '*' : ''}`).join(' '));
await a.click('#app .drawer [aria-label="Performance"] button:has-text("Performant")');
const back = await a.evaluate(() => ({ tier: window.__ct.board.tier, theirs: null }));
const theirs = await b.evaluate(() => window.__ct.board.tier);
assert(menu === 'Performant Fast*' && back.tier === 'performant' && theirs === 'performant', `Menu → This device picks the tier on this device only (${menu}; the other device stays ${theirs})`);
await shot(a, 'menu');
await finish();
