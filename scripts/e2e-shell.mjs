// End-to-end check of the redesigned chrome (``, src/app.ts), on phone viewports.
//   npm run build && node scripts/e2e-shell.mjs
// It grows with the redesign and takes the place of the phone section of e2e.mjs when the
// new chrome takes over. Every state the dock can be in goes through `layout()`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launch } from './e2e-lib.mjs';

const require = createRequire(import.meta.url);
let pw, channel;
try { pw = require('playwright'); } catch { pw = require('playwright-core'); channel = 'chrome'; }
const { chromium, devices } = pw;

const PORT = Number(process.env.E2E_PORT ?? 4198), RELAY = PORT + 1;
const SLOW = +(process.env.E2E_SLOW ?? 1);
const procs = [
  spawn('node', ['scripts/relay.mjs'], { env: { ...process.env, PORT: String(RELAY) }, stdio: 'ignore' }),
  spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' }),
];
const done = (code) => { procs.forEach((p) => p.kill()); process.exit(code); };
let failed = 0;
const assert = (ok, what) => { console.log(ok ? '  ok  ' : ' FAIL ', what); if (!ok) { failed++; if (!process.env.E2E_KEEP) done(1); } };
process.on('uncaughtException', (e) => { console.error(e); done(1); });
for (let i = 0; i < 120; i++) {
  if (await fetch(`http://localhost:${PORT}/`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 500));
}
await new Promise((r) => setTimeout(r, 1000));

const browser = await launch(); // (scripts/e2e-lib.mjs: software WebGL, and windows with room for the screen)
const SHOTS = process.env.E2E_SHOTS; // a folder: keep a picture of each state

async function join(name, room, viewport) {
  const page = await (await browser.newContext({ ...devices['iPhone 13'], viewport })).newPage();
  page.setDefaultTimeout(30000 * SLOW);
  page.on('pageerror', (e) => { console.log('pageerror', name, e.stack ?? e.message); done(1); });
  await page.goto(`http://localhost:${PORT}/#room=${room}&relays=ws://localhost:${RELAY}`);
  await page.fill('#name', name);
  await page.tap('#join');
  await page.waitForSelector('#app .dock .slot');
  return page;
}

// The screen budget (CLAUDE.md, "Screen real estate drives the design"): how much of the smallest phone the table keeps.
const BUDGET = { rest: 0.85, swapped: 0.8, half: 0.45 };

for (const [label, viewport] of [['portrait', { width: 360, height: 640 }], ['landscape', { width: 640, height: 360 }]]) {
  console.log(`new chrome, phone ${label} ${viewport.width}x${viewport.height}`);
  const p = await join('Mo', `v2-${label}-1234`, viewport);
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const settle = (ms = 150) => p.waitForTimeout(ms * SLOW);
  const tapAt = async ([x, y]) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); await settle(); };
  const dragTo = async ([x0, y0], [x1, y1], steps = 10) => {
    await touch('touchStart', [[x0, y0]]);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]]); await p.waitForTimeout(16); }
    await touch('touchEnd', []);
    await settle();
  };
  const slots = () => p.evaluate(() => [...document.querySelectorAll('#app .dock .slot')].map((b) => b.dataset.slot).join());
  const slot = async (id) => { await p.tap(`#app .dock [data-slot="${id}"]`); await settle(); };
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${label}-${name}.png` }); };
  /** Where a point of the table is on screen. */
  const at = (x, y, z) => p.evaluate(([x, y, z]) => {
    const { board } = window.__ct, c = document.querySelector('#c');
    const s = board.ground.position.clone().set(x, y, z).project(board.camera);
    return [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight];
  }, [x, y, z]);
  /** A free cell of the ground that a finger can reach right now (clear of the chrome, nothing in front of it), other than `not`: its key and where it is on screen. */
  const freeSpot = (not = []) => p.evaluate(([not, w, h]) => {
    const { board, store } = window.__ct, c = document.querySelector('#c');
    for (let x = -3; x <= 8; x++) for (let z = 0; z <= 8; z++) {
      const key = `b:${x},1,${z}`;
      if (not.includes(key) || store.get(key) !== null) continue;
      const s = board.ground.position.clone().set(x + 0.5, 1, z + 0.5).project(board.camera);
      const pt = [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight];
      if (pt[0] < 40 || pt[0] > w - 110 || pt[1] < 90 || pt[1] > h - 150) continue;
      board.aim({ clientX: pt[0], clientY: pt[1] });
      if (board.pickSurface()?.place.join() === `${x},1,${z}` && !board.pickMini() && !board.pickProp()) return { key, pt };
    }
    return null;
  }, [not, viewport.width, viewport.height]);
  /** Bring a mini into view and find a point on it that a finger would hit. */
  const miniPt = async (id) => {
    await p.evaluate((id) => window.__ct.board.focusMini(id), id);
    await settle(900);
    return p.evaluate(([id, w, h]) => {
      const { board, store } = window.__ct, c = document.querySelector('#c'), v = store.get(`m:${id}`);
      const s = board.ground.position.clone().set(v.x + 0.5, v.y + 0.3, v.z + 0.5).project(board.camera);
      const cx = ((s.x + 1) / 2) * c.clientWidth, cy = ((1 - s.y) / 2) * c.clientHeight;
      for (const dy of [0, -10, 10, -20, 20, -30]) for (const dx of [0, -10, 10, -20, 20]) {
        const pt = [cx + dx, cy + dy];
        if (pt[0] < 10 || pt[0] > w - 10 || pt[1] < 10 || pt[1] > h - 10) continue;
        board.aim({ clientX: pt[0], clientY: pt[1] });
        if (board.pickMini() === id) return pt;
      }
      return null;
    }, [id, viewport.width, viewport.height]);
  };
  const st = () => p.evaluate(() => {
    const { board, store } = window.__ct;
    return { picked: board.picked, selected: board.selected, tool: board.tool, brush: board.brush, box: board.pickBox.visible, undo: !document.querySelector('#app .undo').hidden, n: [...store.keys('b:')].length, minis: [...store.keys('m:')].length };
  });
  const get = (k) => p.evaluate((k) => window.__ct.store.get(k), k);
  /** The caption on the dock's edge: what the next touch does, while the dock is in a modal state ('' when it is not). */
  const caption = () => p.evaluate(() => { const c = document.querySelector('#app .caption'); return c.hidden ? '' : c.textContent; });

  /** Nothing overlaps or leaves the screen, every target is big enough, the dock holds at most six, and the table keeps its share. */
  const layout = (share) => p.evaluate((share) => {
    const bad = [];
    const boxes = [...document.querySelectorAll('#app .dock, #app .undo:not([hidden]), #app .drawer:not([hidden]), #app .turn:not([hidden]), #app .hotbar:not([hidden]), #app .caption:not([hidden]), #app .portrait:not([hidden])')].map((e) => ({ id: e.className, r: e.getBoundingClientRect() }));
    let covered = 0;
    for (const a of boxes) {
      if (share !== null) covered += a.r.width * a.r.height;
      if (a.r.left < 0 || a.r.top < 0 || a.r.right > innerWidth + 0.5 || a.r.bottom > innerHeight + 0.5) bad.push(`${a.id} off-screen`);
      for (const b of boxes) if (a.id < b.id && a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom) bad.push(`${a.id} overlaps ${b.id}`);
    }
    const n = document.querySelectorAll('#app .dock .slot').length;
    if (n > 6) bad.push(`${n} slots in the dock`);
    for (const b of document.querySelectorAll('#app button')) {
      const r = b.getBoundingClientRect();
      if (b.offsetParent && (r.width < 43.5 || r.height < 43.5)) bad.push(`small target ${b.dataset.slot || b.title} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    // (A row that scrolls sideways, as the strip of panoramas does, holds more than it shows: what is past its edge is scrolled to, not cut off.)
    const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) { const q = p.getBoundingClientRect(); return q.left >= -0.5 && q.right <= innerWidth + 0.5; } return false; };
    for (const b of document.querySelectorAll('#app .drawer:not([hidden]) :is(button, input, select)')) { const r = b.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 0.5 || r.left < -0.5) && !scrolls(b)) bad.push(`${b.textContent || b.placeholder} sticks out sideways`); }
    for (const s of document.querySelectorAll('#app .dock .slot span')) if (s.scrollWidth > s.clientWidth + 1) bad.push(`label cut off: ${s.textContent}`);
    for (const i of document.querySelectorAll('input, textarea')) if (i.offsetParent && parseFloat(getComputedStyle(i).fontSize) < 16) bad.push(`input ${i.id} under 16px`);
    if (document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth) bad.push('the page scrolls sideways');
    const table = 1 - covered / (innerWidth * innerHeight);
    if (share !== null && table < share) bad.push(`the table keeps ${(table * 100).toFixed(1)}% of the screen, under ${share * 100}%`);
    return bad;
  }, share);
  const fits = async (what, share = BUDGET.swapped) => { const bad = await layout(share); assert(!bad.length, `${what}: layout holds${bad.length ? ` — ${bad.join('; ')}` : ''}`); await shot(what.replace(/\W+/g, '-')); };

  assert(await p.evaluate(() => !document.querySelector('#welcome')), 'the lobby is gone and the table is up');
  assert(await slots() === 'build,dice,ruler,fog,fight,table', `a GM in Play sees six slots (${await slots()})`);
  const rail = await p.evaluate(() => { const r = document.querySelector('#app .dock').getBoundingClientRect(); return r.height > r.width; });
  assert(rail === (label === 'landscape'), label === 'landscape' ? 'held sideways, the dock is a rail on the side' : 'held upright, the dock is one row along the bottom');
  assert(!(await st()).undo, 'no Undo pair while there is nothing to undo');
  await fits('play, nothing selected', BUDGET.rest);

  // Something to work on: the starter scene, as one step.
  await p.evaluate(() => window.__ct.session.starterScene());
  await settle(400);
  const scene = await st();
  assert(scene.n > 400 && scene.minis === 3, `a starter scene is on the table (${scene.n} pieces, ${scene.minis} minis)`);

  // ---- Play: carrying a mini shows how far, and can be taken back ----
  const knight = await get('m:start-knight');
  // The figures are modelled pieces that arrive a moment after the table, and every figure is built again whenever a pack
  // of models arrives: wait until the scene's packs are all in and a finger could find one, and until the camera has come
  // to rest (a new scene is flown to, and the controls coast). Otherwise the finger lands where the knight was.
  await p.waitForFunction(() => {
    const { board, store } = window.__ct, c = document.querySelector('#c'), v = store.get('m:start-knight');
    const s = board.ground.position.clone().set(v.x + 0.5, v.y + 0.4, v.z + 0.5).project(board.camera);
    const pt = [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight], last = window.__knightAt;
    window.__knightAt = pt;
    window.__still = last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.5 && !board.glide ? (window.__still ?? 0) + 1 : 0;
    board.aim({ clientX: pt[0], clientY: pt[1] });
    return window.__ct.kitLoading() === 0 && board.pickMini() === 'start-knight' && window.__still >= 3;
  });
  const from = await at(knight.x + 0.5, knight.y + 0.4, knight.z + 0.5), to = await at(knight.x + 3.5, knight.y, knight.z + 2.5);
  await touch('touchStart', [from]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10 + 44]]); await p.waitForTimeout(16); }
  // (The finger is still down. Moves reach the page with its frames, and a software-drawn frame can take a while: wait for the ruler.)
  assert(await p.waitForFunction(() => window.__ct.board.rulers.has('drag'), null, { timeout: 8000 * SLOW }).then(() => true, () => false), 'a carried mini shows its distance while it is in the air');
  await touch('touchEnd', []);
  await settle(300);
  const moved = await get('m:start-knight'), after = await st();
  assert((moved.x !== knight.x || moved.z !== knight.z) && !(await p.evaluate(() => window.__ct.board.rulers.has('drag'))), `it lands where it was put, and the distance goes (${knight.x},${knight.z} to ${moved.x},${moved.z})`);
  assert(after.undo && after.selected === 'start-knight', 'in Play the Undo pair appears after a move, and the mini is selected');
  await p.evaluate(() => { const b = document.querySelector('#app .undo [data-u="undo"]'); if (b.offsetParent) b.click(); }); // (in Play the pair only stays a few seconds: no waiting between seeing it and using it)
  await settle();
  const back = await get('m:start-knight');
  assert(back.x === knight.x && back.z === knight.z, 'Undo puts the mini back');
  assert(await slots() === 'hp,hide,more,done', `the selected mini decides the dock (${await slots()})`);
  await fits('play, mini selected');
  await slot('done');
  assert((await st()).selected === null && await slots() === 'build,dice,ruler,fog,fight,table', 'Done lets go of it');

  // ---- Build: select first ----
  await slot('build');
  assert(await slots() === 'play,area,place,land,erase,table' && (await st()).tool === 'pick', `Build opens with nothing in hand (${await slots()})`);
  await fits('build, nothing selected', BUDGET.rest);

  await tapAt(await at(2.5, 1.15, 1.5)); // the campfire
  let s = await st();
  assert(s.picked.join() === 'b:2,1,1' && s.box, `a tap selects the piece under the finger (${s.picked})`);
  assert(await slots() === 'move,turn,copy,remove,more,done', `and the dock becomes what can be done to it (${await slots()})`);
  await fits('build, piece selected');

  // One finger away from the selection is the camera: nothing on the table changes.
  const cam = () => p.evaluate(() => window.__ct.board.camera.position.toArray().map((v) => +v.toFixed(2)).join());
  const cam0 = await cam();
  await dragTo([viewport.width * 0.25, viewport.height * 0.2], [viewport.width * 0.45, viewport.height * 0.3]);
  s = await st();
  assert(await cam() !== cam0 && s.n === scene.n && s.picked.join() === 'b:2,1,1', 'one finger on empty ground moves the camera and edits nothing');

  // Two fingers never edit, even starting on the selection.
  const fire = await at(2.5, 1.15, 1.5);
  await touch('touchStart', [fire]);
  await touch('touchStart', [fire, [fire[0] + 90, fire[1]]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[fire[0] - i * 6, fire[1]], [fire[0] + 90 + i * 6, fire[1]]]);
  await touch('touchEnd', [[fire[0] + 126, fire[1]]]);
  await touch('touchEnd', []);
  await settle();
  assert((await get('b:2,1,1'))?.i === 'campfire' && (await st()).n === scene.n, 'a second finger never moves the selection');

  await slot('copy');
  s = await st();
  assert(s.n === scene.n + 1 && s.picked.length === 1 && s.picked[0] !== 'b:2,1,1' && (await get(s.picked[0])).i === 'campfire', `Duplicate puts a copy beside it and selects the copy (${s.picked})`);
  assert(s.undo, 'in Build the Undo pair is there');
  await fits('build, after duplicate');
  await p.tap('#app .undo [data-u="undo"]');
  await settle();
  assert((await st()).n === scene.n, 'Undo takes the copy away');
  await p.tap('#app .undo [data-u="redo"]');
  await settle();
  assert((await st()).n === scene.n + 1, 'Redo brings it back');
  await p.tap('#app .undo [data-u="undo"]');
  await settle();

  // A chair has a facing.
  await tapAt(await at(0.5, 1.4, -1.5));
  s = await st();
  if (s.picked.join() === 'b:0,1,-2') {
    await slot('turn');
    assert((await get('b:0,1,-2')).r === 2, 'Turn turns the selected prop a quarter');
    await p.tap('#app .undo [data-u="undo"]');
    await settle();
  } else assert(true, `(the chair is behind something from here: ${s.picked})`);

  // Dragging the selection carries it.
  await tapAt(await at(2.5, 1.15, 1.5));
  assert((await st()).picked.join() === 'b:2,1,1', 'the campfire is selected again');
  const there = await freeSpot(['b:2,1,1']);
  await dragTo(await at(2.5, 1.15, 1.5), [there.pt[0], there.pt[1] + 44], 14); // (what is carried floats above the fingertip)
  s = await st();
  assert(s.picked.join() === there.key && (await get('b:2,1,1')) === null && (await get(there.key)).i === 'campfire' && s.n === scene.n, `a finger on the selection carries it somewhere else (to ${s.picked}, aimed at ${there.key})`);
  const carried = s.picked[0];

  // Move, then a tap: the same thing for a finger that would rather not drag.
  await slot('move');
  assert(await p.evaluate(() => window.__ct.board.placing && document.querySelector('[data-slot="move"]').classList.contains('on')), 'Move lights up and waits for a touch');
  assert(await caption() === 'Tap where it goes', `the caption says what the next touch does (${await caption()})`);
  const next = await freeSpot([carried]);
  await tapAt(next.pt);
  s = await st();
  assert(s.picked.join() === next.key && (await get(next.key)).i === 'campfire' && (await get(carried)) === null && !(await p.evaluate(() => window.__ct.board.placing)), `a tap says where it goes (${s.picked})`);

  await slot('remove');
  s = await st();
  assert(s.n === scene.n - 1 && !s.picked.length && await slots() === 'play,area,place,land,erase,table', 'Delete removes it without asking, and the dock goes back');
  await p.tap('#app .undo [data-u="undo"]');
  await settle();
  assert((await st()).n === scene.n, 'because Undo brings it back');

  // A mini is finished where it is placed: the same tools, in Build.
  await tapAt(await miniPt('start-wolf'));
  assert((await st()).selected === 'start-wolf' && await slots() === 'move,turn,copy,remove,more,done', `a mini selected in Build gets the same dock (${await slots()})`);
  await slot('copy');
  s = await st();
  assert(s.minis === 4 && s.selected !== 'start-wolf' && (await get(`m:${s.selected}`)).k === 'wolf', 'Duplicate makes another wolf and selects it');
  await slot('remove');
  assert((await st()).minis === 3 && (await st()).selected === null, 'and Delete takes it off again');

  // ---- Build: the mode, then the tools, then the Menu; a tool with choices swaps them in until Done ----
  assert(await slots() === 'play,area,place,land,erase,table', `Build's dock is the mode, its four tools and the Menu (${await slots()})`);
  await slot('place');
  assert(await p.evaluate(() => window.__ct.ui.drawer.id === 'pieces' && document.querySelectorAll('.drawer .tile').length > 80), 'Place opens the library: every piece, by shelf');
  assert(await p.evaluate(() => ['Stone room', 'Timber room', 'Rubble'].every((n) => [...document.querySelectorAll('.drawer .tile')].some((t) => t.title === n))), 'rooms and scatters are pieces of the library too');
  await fits('build, library open', null);
  await p.fill('.drawer input[type=search]', 'barr');
  await settle();
  assert(await p.evaluate(() => document.querySelector('.drawer .tile')?.title === 'Barrel' && document.querySelectorAll('.drawer .tile').length < 6), 'one search finds a piece whatever shelf it is on');
  await p.tap('.drawer .tile');
  await settle();
  s = await st();
  assert(s.tool === 'build' && s.brush === 'barrel' && await p.evaluate(() => window.__ct.ui.drawer.id === null) && await slots() === 'hand,rot,sample,done', `picking one puts it in hand and the library away (${s.brush}; ${await slots()})`);
  assert(/^Tap to place/.test(await caption()) && await p.evaluate(() => getComputedStyle(document.querySelector('#app .caption')).pointerEvents) === 'none', `with a brush in hand the caption says how it paints, and a touch goes through it (${await caption()})`);
  await fits('build, brush in hand');
  await slot('done');
  await slot('place');
  assert((await st()).brush === 'barrel' && (await st()).tool === 'build', 'the next time, Place has the last piece in hand at once');
  await p.fill('.drawer input[type=search]', 'stone room');
  await settle();
  await p.tap('.drawer .tile');
  await settle();
  assert((await st()).brush === 'room' && await p.evaluate(() => window.__ct.ui.drawer.id === null), 'a room is placed from the library like any piece');
  await slot('done');
  // Land: its brushes are the dock until Done
  await slot('land');
  assert((await st()).brush === 'raise' && await slots() === 'raise,lower,level,paint,size,done' && await p.evaluate(() => document.querySelector('[data-slot="raise"]').classList.contains('on')), `Land puts the raise brush in hand, its brushes in the dock (${await slots()})`);
  assert(/raise the land/.test(await caption()), `and says what a touch does (${await caption()})`);
  await fits('build, land');
  await slot('paint');
  assert((await st()).brush === 'paint' && await p.evaluate(() => window.__ct.ui.drawer.id === null), 'Paint is a brush of Land');
  await slot('paint');
  assert(await p.evaluate(() => window.__ct.ui.drawer.id === 'paint' && document.querySelectorAll('.drawer .tile').length >= 10), 'tapped again, Paint asks which ground');
  await fits('build, paint with', BUDGET.half);
  await p.tap('.drawer .tile:has-text("Sand")');
  await settle();
  assert(await p.evaluate(() => window.__ct.board.paintWith === 'sand' && document.querySelector('[data-slot="paint"] span').textContent === 'Sand'), 'and the slot is named after it');
  await slot('done');
  await slot('place');
  await p.fill('.drawer input[type=search]', 'crate');
  await settle();
  await p.tap('.drawer .tile');
  await settle();
  const hand = () => p.evaluate(() => document.querySelector('[data-slot="hand"] span').textContent);
  await slot('sample');
  await tapAt(await at(3.5, 1.4, 0.5)); // the crate by the fire
  s = await st();
  assert(s.brush === 'crate' && await hand() === 'Crate' && s.n === scene.n, `Pick takes a piece from the scene as the brush (${s.brush})`);
  const before = s.n;
  const spot = await freeSpot();
  await tapAt(spot.pt);
  assert((await st()).n === before + 1, 'a tap places one');
  await touch('touchStart', [[viewport.width * 0.3, viewport.height * 0.3]]);
  await touch('touchStart', [[viewport.width * 0.3, viewport.height * 0.3], [viewport.width * 0.6, viewport.height * 0.3]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[viewport.width * 0.3 - i * 5, viewport.height * 0.3], [viewport.width * 0.6 + i * 5, viewport.height * 0.3]]);
  await touch('touchEnd', [[viewport.width * 0.6 + 30, viewport.height * 0.3]]);
  await touch('touchEnd', []);
  await settle();
  assert((await st()).n === before + 1, 'two fingers with a brush in hand are still the camera');
  await slot('done');
  // Erase: a tool without choices lights up where it stands; it takes things and figures, never the land
  await slot('erase');
  assert((await st()).brush === 'erase' && await slots() === 'play,area,place,land,erase,table' && await p.evaluate(() => document.querySelector('[data-slot="erase"]').classList.contains('on')), 'Erase lights up in its place');
  assert(/land stays/.test(await caption()), `and says the land stays (${await caption()})`);
  const [sx, , sz] = spot.key.slice(2).split(',').map(Number);
  await p.evaluate(([x, z]) => window.__ct.board.lookAt(x + 0.5, 1, z + 0.5), [sx, sz]); // (the two fingers took the camera away from it)
  await settle(1200);
  const aim = await at(sx + 0.5, 1.3, sz + 0.5);
  const sees = await p.evaluate(([x, y, k]) => { const b = window.__ct.board; b.aim({ clientX: x, clientY: y }); const el = document.elementFromPoint(x, y); return `${b.eraseAt()} on ${k}=${JSON.stringify(window.__ct.store.get(k))} under ${el?.id || el?.className} at ${Math.round(x)},${Math.round(y)}`; }, [...aim, spot.key]);
  await tapAt(aim);
  assert((await st()).n === before, `it takes the crate placed there (${sees})`);
  await tapAt(await at(sx + 0.5, 1, sz + 0.5));
  assert((await st()).n === before && await get(`b:${sx},0,${sz}`) !== null, 'and then not the ground under it');
  await p.evaluate(([x, z]) => window.__ct.store.set('m:erasable', { k: 'wolf', c: '#ccc', x, y: 1, z }), [sx, sz]);
  await settle(300);
  await tapAt(await miniPt('erasable'));
  assert(await get('m:erasable') === null, 'a figure goes like anything else');
  await slot('erase');
  assert((await st()).tool === 'pick' && await slots() === 'play,area,place,land,erase,table', 'tapped again, Erase is put down');

  // Back to Play: the selection and the camera come along.
  await tapAt(await miniPt('start-wolf'));
  const camB = await cam();
  await p.evaluate(() => window.__ct.session.setMode('play'));
  await settle();
  assert((await st()).selected === 'start-wolf' && await cam() === camB && await slots() === 'hp,hide,more,done', 'going to Play keeps the selection and the camera');

  // ---- Play: hit points by number pad, the fight, dice, tools, the table ----
  await slot('hp');
  await fits('play, number pad', BUDGET.half);
  for (const d of ['1', '2']) await p.tap(`.drawer .keys button:text-is("${d}")`);
  await p.tap('.drawer button:has-text("Max")');
  await settle();
  assert((await get('m:start-wolf')).mhp === 12 && (await get('m:start-wolf')).hp === 12, 'the pad sets a maximum, and a new bar starts full');
  await p.tap('.drawer .keys button:text-is("5")');
  await p.tap('.drawer button:has-text("Damage")');
  await settle();
  assert((await get('m:start-wolf')).hp === 7, 'damage is typed as a number, not tapped one point at a time');
  await slot('more');
  await fits('play, figure details', BUDGET.half);
  await p.fill('.drawer input[aria-label="Name"]', 'Greyback');
  await p.keyboard.press('Tab');
  await settle();
  assert((await get('m:start-wolf')).n === 'Greyback', 'a figure is named where it stands');
  await slot('done');
  await slot('fight');
  await p.tap('.drawer button:has-text("Start")');
  await settle(300);
  const fight = await p.evaluate(() => { const f = window.__ct.session.fight(); return { n: f.order.length, cur: f.current?.id, strip: !document.querySelector('#app .turn').hidden }; });
  assert(fight.n === 3 && !!fight.cur, `Start puts everyone in the fight with a roll (${fight.n} in order)`);
  await fits('play, fight', BUDGET.half);
  await p.tap('.drawer header button');
  await settle();
  assert(await p.evaluate(() => !document.querySelector('#app .turn').hidden), 'with the tracker put away, the turn strip shows who is up');
  await fits('play, turn strip');
  await p.tap('#app .turn .next');
  await settle();
  assert(await p.evaluate((was) => window.__ct.session.fight().current?.id !== was, fight.cur), 'Next on the strip passes the turn');
  await slot('fight');
  await p.tap('.drawer button:has-text("End fight")');
  await settle();
  assert(await p.evaluate(() => window.__ct.session.fight().order.length === 0 && document.querySelector('#app .turn').hidden), 'End fight ends it at once');
  await p.tap('.drawer header button');
  await p.evaluate(() => { const b = document.querySelector('#app .undo [data-u="undo"]'); if (b.offsetParent) b.click(); }); // (in Play the pair only stays a few seconds: no waiting between seeing it and using it)
  await settle();
  assert(await p.evaluate(() => window.__ct.session.fight().order.length === 3), 'and Undo brings the fight back');
  await p.evaluate(() => window.__ct.session.endFight());
  await slot('dice');
  await fits('play, dice', BUDGET.half);
  await p.tap('.drawer .dice button:text-is("d20")');
  await settle();
  assert(await p.evaluate(() => window.__ct.board.hand.length === 1 && document.querySelector('[data-slot="dice"]').dataset.n === '1'), 'a die picked up is in the hand, and the Dice slot says so');
  await p.tap('.drawer .dice button[title="Put the dice back"]');
  await p.tap('.drawer header button');
  await settle();
  assert(await slots() === 'build,dice,ruler,fog,fight,table', `Play's dock is the mode, its tools and the Menu (${await slots()})`);
  await slot('ruler');
  assert((await st()).tool === 'ruler' && await slots() === 'line,circle,cone,blast,done', `Measure brings its own dock (${await slots()})`);
  assert(/measure/.test(await caption()), `and its caption (${await caption()})`);
  await fits('play, ruler');
  await slot('done');
  assert((await st()).tool === 'move' && await caption() === '', 'and Done puts it away, caption and all');
  // Notices: a newer one steps the one before down beside it rather than wiping it, two at most; a name comes in its colour.
  const lines = await p.evaluate(() => {
    const { notice } = window.__ct.ui;
    notice.say('One');
    notice.say('Two');
    notice.say('hello there', 4000, { name: 'Ann', color: 'rgb(229, 72, 77)' });
    notice.say('Four');
    const top = document.querySelector('#app .notice'), old = [...document.querySelectorAll('#app .notice-old')];
    return { top: top.textContent, old: old.map((o) => o.textContent), colour: old[0]?.querySelector('b')?.style.color, through: getComputedStyle(top).pointerEvents };
  });
  assert(lines.top === 'Four' && lines.old.join('|') === 'Ann hello there|Two' && lines.colour === 'rgb(229, 72, 77)' && lines.through === 'none', `notices stack, newest on top, three at most, names in colour (${JSON.stringify(lines)})`);
  await p.evaluate(() => window.__ct.ui.notice.clear());
  await slot('table');
  await fits('play, menu', null);
  await p.tap('.drawer .pano[data-pano="table"]'); // a panorama brings its own light: the sky is the bare table's
  await settle();
  await p.tap('.drawer .chips button:text-is("Night")');
  await settle();
  assert(await get('at:sky') === 'night', 'the Menu changes the sky in one tap');
  const once = await p.evaluate(() => { const t = [...document.querySelectorAll('.drawer button')].map((b) => b.textContent.trim()).filter(Boolean); return ['Photo', 'New scene', 'Invite someone', 'Night'].filter((n) => t.filter((x) => x === n).length !== 1); });
  assert(!once.length, `each thing has one place in the Menu (${once})`);
  await p.tap('.drawer header button');
  // Photo mode: the chrome steps aside for the table, a picture can be taken, and the cross brings it all back.
  await slot('table');
  await p.tap('.drawer button:has-text("Photo")');
  await settle(300);
  const photo = await p.evaluate(async () => {
    const shown = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    const pic = await window.__ct.board.snapshot();
    return { on: document.body.classList.contains('photo'), dock: shown('#app .dock'), shutter: shown('.photo-bar .shutter'), close: shown('.photo-bar .close'), drawer: window.__ct.ui.drawer.id, pic: pic ? `${pic.type} ${pic.size > 2000}` : null };
  });
  assert(photo.on && !photo.dock && photo.shutter && photo.close && photo.drawer === null && photo.pic === 'image/jpeg true', `photo mode hides the chrome and can take a picture of the table (${JSON.stringify(photo)})`);
  const target = await p.evaluate(() => { const r = document.querySelector('.photo-bar .shutter').getBoundingClientRect(); return Math.min(r.width, r.height); });
  assert(target >= 44, `the shutter is a big target (${Math.round(target)}px)`);
  await p.tap('.photo-bar .close');
  await settle(300);
  assert(await p.evaluate(() => !document.body.classList.contains('photo') && !document.querySelector('.photo-bar') && getComputedStyle(document.querySelector('#app')).display !== 'none'), 'and the cross brings the chrome back');
  await slot('table');
  await fits('table', null);
  assert(await p.evaluate(() => document.querySelectorAll('.drawer .rowlink').length >= 4), 'Table lists the pages for getting a table ready');
  await p.tap('.drawer .rowlink:has-text("Theme")');
  await settle(300);
  assert(await p.evaluate(() => !document.querySelector('#prepPages').hidden && getComputedStyle(document.querySelector('#app')).display === 'none'), 'a page takes the whole screen');
  await p.tap('#prepPageBack');
  await settle(300);
  if (await p.evaluate(() => !document.querySelector('#prepPages').hidden)) { await p.tap('#prepPageBack'); await settle(300); }
  assert(await p.evaluate(() => document.querySelector('#prepPages').hidden && getComputedStyle(document.querySelector('#app')).display !== 'none'), 'and Back returns to the table');

  // ---- a player: fewer slots, and no building ----
  if (label === 'portrait') {
    await p.evaluate(() => window.__ct.session.setGM(true));
    const q = await join('Pip', `v2-${label}-1234`, viewport);
    await q.waitForFunction(() => !window.__ct.session.full() && [...window.__ct.store.keys('m:')].length === 3);
    await q.waitForTimeout(200 * SLOW);
    const qs = await q.evaluate(() => [...document.querySelectorAll('#app .dock .slot')].map((b) => b.dataset.slot).join());
    assert(qs === 'dice,ruler,chat,table', `a player's dock is shorter and has no Build (${qs})`);
    assert(await q.evaluate(() => { window.__ct.session.setMode('build'); return window.__ct.board.tool; }) === 'move', 'and Build is not theirs to enter');
    await q.close();
  }
  await p.close();
}

await browser.close();
console.log(failed ? `${failed} failed` : 'all good');
done(failed ? 1 : 0);
