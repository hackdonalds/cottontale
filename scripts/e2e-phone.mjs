// End-to-end check of the engine and the full-screen pages on a phone, through the chrome everyone
// gets (src/app.ts): real touch events, on the smallest phone the layout must hold on, both ways up.
//   npm run build && node scripts/e2e-phone.mjs
// This carries over the phone section of scripts/e2e.mjs (which drove the chrome behind `?ui=1`):
// what a finger does to the table (place, paint, walls, rooms, scatter, the land, measuring, pings,
// shots, shoves, blasts, breaking, dice, shaking, the boulder, the camera) and the pages a phone
// reaches (Prep: Theme and its editor, Sound, Rules and the character sheet, Import, Packs, models).
// The dock, the drawers and the library have their own suites (scripts/e2e-shell.mjs and others); here every state
// that is opened still goes through `layout()`.
import { STATUE, TOKEN, chooseFile, count, cutAlpha, get, hands, phone, PHONE, SLOW, start, wavFile } from './e2e-lib.mjs';

const { join, assert, finish, BLOSSOM } = await start({ port: 4520, blossom: true });

const ok = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: timeout * SLOW }).then(() => true, () => false);

for (const label of ['portrait', 'landscape'].filter((l) => !process.env.E2E_ONLY || l === process.env.E2E_ONLY)) { // (E2E_ONLY=landscape runs one way up alone)
  const V = PHONE[label], tall = label === 'portrait';
  console.log(`phone ${label} ${V.width}x${V.height}`);
  const p = await join('Mo', `phone-${label}-1234`, phone(label));
  const { touch, settle, tapAt, dragTo, slots, at, shot: snap } = await hands(p);
  const slot = async (id) => { await p.tap(`#app .dock [data-slot="${id}"]`); await settle(); };
  const shot = (name) => snap(`phone-${label}-${name}`);
  // The middle of the table that shows: the dock is a row along the bottom, or a rail on the right.
  const [cx, cy] = tall ? [V.width / 2, (V.height - 52) / 2] : [(V.width - 52) / 2, V.height / 2];
  const cells = () => p.evaluate(() => [...window.__ct.store.keys('b:')]);
  const keys = (prefix) => p.evaluate((q) => [...window.__ct.store.keys(q)], prefix);
  const st = () => p.evaluate(() => { const { board, ui } = window.__ct; return { tool: board.tool, brush: board.brush, selected: board.selected, drawer: ui.drawer.id }; });
  /** Is the table itself under this point (and not the dock, a drawer, the hotbar, the Undo pair)? */
  const bare = (pt) => p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id === 'c', pt);
  /** A tap on the table: it says so if the chrome is in the way, rather than tapping a button by mistake. */
  const tap = async (pt) => { if (!await bare(pt)) throw new Error(`the chrome covers ${pt.map(Math.round)} (${await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${e?.className}`; }, pt)})`); await tapAt(pt); };
  const drag = async (a, b, steps = 10) => { if (!await bare(a) || !await bare(b)) throw new Error(`the chrome covers ${a.map(Math.round)} or ${b.map(Math.round)}`); await dragTo(a, b, steps); };
  const closeDrawer = async () => { if (await p.evaluate(() => window.__ct.ui.drawer.id !== null)) { await p.tap('#app .drawer header button'); await settle(); } };
  /** Put down whatever is in hand or selected, and be in Play or Build, by the dock. */
  const toMode = async (mode) => {
    await closeDrawer();
    for (let i = 0; i < 3 && (await slots()).split(',').includes('done'); i++) await slot('done');
    if ((await slots()).split(',').includes(mode)) await slot(mode);
    assert(await p.evaluate((m) => window.__ct.session.mode() === m, mode), `(the dock leads to ${mode}: ${await slots()})`);
  };
  /** Take a piece in hand as a finger does: Place, one search, a tap on the tile. */
  const pick = async (name) => {
    let s = await slots();
    if (!s.includes('hand') && !s.includes('place')) { await slot('done'); s = await slots(); } // (another tool's choices are up: put it down)
    await slot(s.includes('hand') ? 'hand' : 'place');
    if (await p.evaluate(() => window.__ct.ui.drawer.id !== 'pieces')) await slot(s.includes('hand') ? 'hand' : 'place'); // (Place with the library already open shuts it)
    await p.fill('.drawer input[type=search]', name);
    await settle();
    await p.tap(`.drawer .tile[title="${name}"]`);
    await settle();
  };
  const undo = async () => { await p.tap('#app .undo [data-u="undo"]'); await settle(); };
  /** Open a drawer of the dock and tap one of its buttons. */
  const inDrawer = async (slotId, button) => {
    if ((await st()).drawer !== slotId) await slot(slotId);
    await p.tap(`.drawer ${button}`);
    await settle();
  };
  /** What the dice and chat log says: it is read where a player reads it, in the Dice drawer. */
  const said = async (re, timeout = 30000) => {
    if ((await st()).drawer !== 'dice') await p.evaluate(() => document.querySelector('#app .dock [data-slot="dice"], #app .dock [data-slot="chat"]')?.click());
    const found = await ok(p, (src) => new RegExp(src).test(document.querySelector('.drawer .msgs')?.textContent ?? ''), re.source, timeout);
    await closeDrawer();
    return found;
  };

  /**
   * Nothing overlaps or leaves the screen, every target is big enough, no input makes iOS zoom, the page does not
   * scroll sideways. The chrome's own boxes, and those of the full-screen pages and the character sheet it reuses.
   */
  const layout = () => p.evaluate(() => {
    const bad = [], seen = (e) => !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const boxes = ['#app .dock', '#app .undo', '#app .drawer', '#app .turn', '#app .hotbar', '#app .portrait', '#hud .sheet:not(.closed)', '#prepPages:not([data-see])', '#prepPages[data-see] #prepBar', '#ted', '#tedDo']
      .map((q) => [q, document.querySelector(q)]).filter(([, e]) => e && seen(e)).map(([q, e]) => ({ id: q, r: e.getBoundingClientRect() }));
    for (const a of boxes) {
      if (a.r.left < -0.5 || a.r.top < -0.5 || a.r.right > innerWidth + 0.5 || a.r.bottom > innerHeight + 0.5) bad.push(`${a.id} off-screen`);
      for (const b of boxes) if (a.id < b.id && a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5) bad.push(`${a.id} overlaps ${b.id}`);
    }
    const n = document.querySelectorAll('#app .dock .slot').length;
    if (n > 6) bad.push(`${n} slots in the dock`);
    for (const b of document.querySelectorAll('#app button, #hud button')) {
      const r = b.getBoundingClientRect();
      if (seen(b) && b.offsetParent && (r.width < 43.5 || r.height < 43.5)) bad.push(`small target ${b.dataset.slot || b.id || b.title || b.textContent.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) { const q = p.getBoundingClientRect(); return q.left >= -0.5 && q.right <= innerWidth + 0.5; } return false; }; // (a row that scrolls sideways holds more than it shows)
    for (const b of document.querySelectorAll('#app .drawer:not([hidden]) :is(button, input, select)')) { const r = b.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 0.5 || r.left < -0.5) && !scrolls(b)) bad.push(`${b.textContent || b.placeholder} sticks out sideways`); }
    for (const i of document.querySelectorAll('input, textarea, select')) if (seen(i) && i.type !== 'range' && i.type !== 'file' && i.type !== 'color' && i.type !== 'checkbox' && parseFloat(getComputedStyle(i).fontSize) < 16) bad.push(`input ${i.id || i.getAttribute('aria-label') || i.placeholder} under 16px`);
    if (document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth) bad.push('the page scrolls sideways');
    return bad;
  });
  let bad = [];
  /** How much of the canvas the board has been told is covered (so that "the middle of the table" is the middle of what shows). */
  const insetOf = () => p.evaluate(() => { const i = window.__ct.board.inset; return `${i.bottom},${i.right}`; });
  const atRest = await insetOf();
  await p.evaluate(() => { window.__vib = []; navigator.vibrate = (x) => (window.__vib.push(x), true); }); // what the phone's motor is asked to do

  // (e2e.mjs 938–967, the start card and the folding shelf, belonged to the old chrome: the first run is checked by
  // e2e-lobby.mjs, and "picking a piece puts it in hand and the library away" by e2e-shell.mjs.)
  assert(await slots() === 'build,dice,ruler,fog,fight,table', `the table is up, in Play (${await slots()})`);

  // ---- Build by touch: a tap places, a drag paints one flat layer, two fingers never edit ----
  await slot('build');
  await pick('Grass');
  assert((await st()).brush === 'grass' && (await st()).tool === 'build' && (await st()).drawer === null, 'a piece picked in the library is in hand, and the library is out of the way');
  await tap([cx, cy]);
  assert((await cells()).length === 1, 'tap places one block');
  assert(await p.evaluate(() => window.__vib.some((x) => x > 0)), 'and the finger feels it go down');

  await drag([cx - 130, cy + 24], [cx + 14, cy + 72], 12);
  const painted = await cells();
  assert(painted.length > 3 && painted.every((k) => k.split(',')[1] === '0'), `one-finger drag paints a flat layer (${painted.length} cells)`);
  await undo();
  assert((await cells()).length === 1, 'the Undo button reverts the whole stroke');

  await touch('touchStart', [[cx - 60, cy]]);
  await touch('touchStart', [[cx - 60, cy], [cx + 60, cy]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[cx - 60 - i * 8, cy - i * 4], [cx + 60 + i * 8, cy + i * 4]]);
  await touch('touchEnd', [[cx + 108, cy + 24]]);
  await touch('touchEnd', []);
  await settle();
  assert((await cells()).length === 1, 'two-finger pinch/twist never edits');

  // A figure, put down by a tap and carried by a finger in Play.
  await pick('Knight');
  assert((await st()).tool === 'mini', 'a figure from the library is in hand');
  await tap([cx + 50, cy + 50]);
  await p.waitForFunction(() => [...window.__ct.store.keys('m:')].length === 1);
  const mini = () => p.evaluate(() => {
    const { board, store } = window.__ct;
    const v = store.get([...store.keys('m:')][0]);
    const s = board.ground.position.clone().set(v.x + 0.5, v.y + 0.3, v.z + 0.5).project(board.camera);
    const c = document.querySelector('#c');
    return { id: [...store.keys('m:')][0].slice(2), x: v.x, z: v.z, sx: ((s.x + 1) / 2) * c.clientWidth, sy: ((1 - s.y) / 2) * c.clientHeight };
  });
  const m0 = await mini();
  await toMode('play');
  await p.waitForFunction((id) => { const { board } = window.__ct, m = board.minis.get(id); return !!m && !m.group.userData.pending; }, m0.id);
  await p.waitForFunction(([x, y, id]) => { const { board } = window.__ct; board.aim({ clientX: x, clientY: y }); return board.pickMini() === id; }, [m0.sx, m0.sy, m0.id]); // (figures are modelled pieces that arrive a moment after the table)
  await touch('touchStart', [[m0.sx, m0.sy]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[m0.sx - i * 12, m0.sy - i * 3]]); await p.waitForTimeout(16); }
  await touch('touchEnd', []);
  await settle();
  const m1 = await mini();
  assert(m1.x !== m0.x || m1.z !== m0.z, 'mini dragged with a finger');

  // A pinch whose first finger lands on a mini still zooms the camera, and leaves the mini put.
  const camDist = () => p.evaluate(() => { const { board } = window.__ct; return board.camera.position.distanceTo(board.controls.target); });
  const d0 = await camDist();
  await touch('touchStart', [[m1.sx, m1.sy]]);
  await touch('touchStart', [[m1.sx, m1.sy], [m1.sx + 140, m1.sy]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[m1.sx + i * 7, m1.sy], [m1.sx + 140 - i * 7, m1.sy]]); await p.waitForTimeout(16); }
  await touch('touchEnd', [[m1.sx + 84, m1.sy]]);
  await touch('touchEnd', []);
  await settle();
  const m2 = await mini();
  assert(m2.x === m1.x && m2.z === m1.z, 'a pinch starting on a mini does not move it');
  assert(await camDist() > d0 + 0.3, 'a pinch starting on a mini zooms the camera');

  // (e2e.mjs 1025–1050 and 1064–1076: the ring around a selected piece and the mini editor are gone. A selected figure
  // decides the dock instead: "play, mini selected", the number pad and the figure's details are laid out and used in e2e-shell.mjs.)
  await p.evaluate((id) => window.__ct.board.select(id), m2.id);
  await settle();
  assert(await slots() === 'hp,hide,more,done', `the selected figure decides the dock (${await slots()})`);

  // Shooting, by touch alone: More offers the kinds as full-size chips, a tap on the table lets fly, and nothing changes.
  await slot('more');
  bad = await layout();
  await p.evaluate(() => document.querySelector('.drawer button[title="Fire bolt"]').scrollIntoView({ block: 'center' }));
  const kinds = await p.evaluate(() => ['Arrow', 'Fire bolt'].map((t) => document.querySelector(`.drawer button[title="${t}"]`)?.getBoundingClientRect()).filter((r) => r && r.width >= 44 && r.height >= 44 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight).length);
  await p.tap('.drawer button[title="Fire bolt"]');
  await settle();
  const aim = await p.evaluate(([w, h]) => {
    const { board, store, ui } = window.__ct, s = board.spotOf(board.selected);
    // Somewhere on the bare table, a little way from the shooter.
    let to = null;
    for (const [dx, dy] of [[110, 30], [-110, 30], [110, -40], [-110, -40], [0, -110], [80, -80], [-80, -80]]) { const x = s.x + dx, y = s.y + dy; if (x > 20 && y > 50 && x < w - 20 && y < h - 20 && document.elementFromPoint(x, y)?.id === 'c') { to = [x, y]; break; } }
    return { to, table: JSON.stringify(store.dump()), armed: !!board.aimed, drawer: ui.drawer.id };
  }, [V.width, V.height]);
  assert(!!aim.to, 'there is bare table beside the figure to aim at');
  await tap(aim.to);
  const flew = await ok(p, () => window.__ct.board.shots.live > 0, null, 5000);
  const landed = await ok(p, () => window.__ct.board.shots.live === 0, null, 8000);
  const shotAfter = await p.evaluate(() => ({ table: JSON.stringify(window.__ct.store.dump()), armed: !!window.__ct.board.aimed, sel: window.__ct.board.selected }));
  assert(kinds === 2 && aim.armed && aim.drawer === null && flew && landed && !shotAfter.armed && shotAfter.table === aim.table && !bad.length,
    `a shot is picked and fired by touch, and changes nothing ${JSON.stringify({ kinds, armed: aim.armed, drawer: aim.drawer, flew, landed, after: shotAfter.armed })} ${bad.join('; ')}`);
  await shot('shot');

  // (e2e.mjs 1078–1085, every category's tray: the library is one drawer now, laid out in e2e-shell.mjs "build, library open".)
  // (e2e.mjs 1102–1169, the old hotbar and `#lib` sheet with its three heights: recents, pinning with the star, search and
  // the hotbar are checked by e2e-hotbar.mjs and e2e-shell.mjs. A drawer has no peek height and nothing is pinned by long-press.)

  // ---- the land, walls on edges, a room in one drag ----
  await toMode('build');
  // Land: a tap with the raise brush lifts the ground a level, and one undo takes it back.
  await slot('land');
  assert((await st()).brush === 'raise', 'Land puts the raise brush in hand');
  const spot = await p.evaluate(() => { // where the one block is on screen now (the pinch moved the camera)
    const { board, store } = window.__ct;
    const [x, y, z] = [...store.keys('b:')][0].slice(2).split(',').map(Number);
    const s = board.ground.position.clone().set(x + 0.5, y + 1, z + 0.5).project(board.camera), c = document.querySelector('#c');
    return [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight];
  });
  await tap(spot);
  assert((await cells()).length === 2 && (await cells()).some((k) => k.split(',')[1] === '1'), 'the raise brush lifts the ground a level');
  await undo();
  assert((await cells()).length === 1, 'and undo lowers it again');
  // Walls: a tap puts one wall on an edge, a drag draws a run, a second finger still never edits.
  await pick('Stone wall');
  await tap([cx - 40, cy + (tall ? 80 : 60)]);
  assert((await keys('w:')).length === 1 && (await cells()).length === 1, 'a wall goes on the edge of a cell, not in it');
  const h = tall ? V.height - 52 : V.height, w = tall ? V.width : V.width - 52; // strokes are placed by the size of the table that shows, so they clear the dock either way up
  await drag([cx - w * 0.4, cy + h * 0.17], [cx + w * 0.3, cy + h * 0.24]);
  const run = await keys('w:');
  assert(run.length >= 3 && new Set(run.slice(1).map((k) => k.split(',')[3])).size === 1, `one-finger drag draws a straight run of wall (${run.length - 1})`);
  await touch('touchStart', [[cx - 60, cy - 40]]);
  await touch('touchStart', [[cx - 60, cy - 40], [cx + 60, cy - 40]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[cx - 60 - i * 6, cy - 40], [cx + 60 + i * 6, cy - 40]]);
  await touch('touchEnd', []);
  await settle();
  assert((await keys('w:')).length === run.length, 'a second finger draws no wall');
  await undo();
  assert((await keys('w:')).length === 1, 'undo takes the whole run back');
  // A room in one drag: walls all round with a doorway, and a floor if there is ground to lay it on.
  await toMode('build');
  await pick('Stone room');
  assert((await st()).brush === 'room' && (await st()).drawer === null, 'a room comes from the library, and the library gets out of the way');
  await drag([cx - w * 0.36, cy - h * 0.22], [cx + w * 0.14, cy - h * 0.06]);
  const room = await p.evaluate(() => [...window.__ct.store.keys('w:')].map((k) => window.__ct.store.get(k).i));
  assert(room.length > 8 && room.filter((i) => i === 'walldoor').length === 1, `dragging the room brush builds a room with one doorway (${room.length - 1} walls)`);
  await shot('room');
  await undo();
  assert((await keys('w:')).length === 1, 'and one undo takes the room away');

  // ---- scatter: kind and count are chosen by touch; a tap pours, a drag strews, a second finger pours nothing ----
  await toMode('build');
  await pick('Coins');
  assert((await st()).brush === 'pour' && (await st()).drawer === null, 'a scatter is a piece of the library: picking one puts the scatter brush in hand');
  const offered = await p.evaluate(() => { const { session } = window.__ct; return session.scatter.kind; });
  const pourCount = () => p.evaluate(() => { const b = document.querySelector('[data-slot="count"]'); return { n: +b.textContent.replace(/\D+/g, ''), tall: b.getBoundingClientRect().height }; });
  let pu = await pourCount();
  const chipTall = pu.tall;
  for (let i = 0; i < 6 && pu.n !== 6; i++) { await slot('count'); pu = await pourCount(); }
  bad = await layout();
  assert(offered === 'coin' && chipTall >= 44 && pu.n === 6 && !bad.length, `the dock says how many a pour drops, and a tap changes it ${JSON.stringify(pu)} ${bad.join('; ')}`);
  const loose = () => p.evaluate(() => [...window.__ct.store.keys('l:')].map((k) => window.__ct.store.get(k).p));
  const poured = (n) => ok(p, (m) => [...window.__ct.store.keys('l:')].length === m && window.__ct.board.loose.playing.length === 0, n, 15000);
  await touch('touchStart', [[cx, cy - h * 0.12]]);
  await touch('touchStart', [[cx, cy - h * 0.12], [cx + 80, cy - h * 0.12]]);
  await touch('touchEnd', []);
  await p.waitForTimeout(400);
  assert(await p.evaluate(() => window.__ct.board.loose.count === 0), 'a second finger pours nothing');
  await tap([cx, cy - h * 0.12]);
  const tapped = await poured(6);
  const span = (ps) => Math.hypot(Math.max(...ps.map((q) => q[0])) - Math.min(...ps.map((q) => q[0])), Math.max(...ps.map((q) => q[2])) - Math.min(...ps.map((q) => q[2]))) / 100;
  const heap = span(await loose());
  await drag([cx - w * 0.33, cy - h * 0.17], [cx + w * 0.28, cy - h * 0.07]);
  const strewn = await poured(12);
  assert(tapped && strewn && (await cells()).length === 1, `a tap pours six coins in a heap (${heap.toFixed(1)} across), a drag strews six more (${span(await loose()).toFixed(1)} across), and nothing else is edited`);
  await shot('scatter');
  await slot('done');
  await slot('erase');
  assert((await st()).brush === 'erase', 'Erase is a tool of Build, beside Place');
  const coin = await p.evaluate(() => { // a coin on screen, clear of the chrome
    const { board } = window.__ct, c = document.querySelector('#c');
    for (const v of board.loose.pieces.values()) {
      const s = board.ground.position.clone().set(...v.p).project(board.camera), x = ((s.x + 1) / 2) * c.clientWidth, y = ((1 - s.y) / 2) * c.clientHeight;
      if (document.elementFromPoint(x, y) === c) return [x, y];
    }
    return null;
  });
  await tap(coin);
  const left = (await loose()).length;
  await undo();
  const again = (await loose()).length;
  await undo();
  await undo();
  assert(left < 12 && again === 12 && (await loose()).length === 0 && (await cells()).length === 1 && (await keys('w:')).length === 1, `a tap with the eraser picks loose pieces up (${12 - left}); undo returns them, then takes back each pour whole`);

  // ---- scenes: generate a dungeon from Menu → New scene; its rooms are listed, one is refurnished alone, a locked one is kept ----
  await toMode('build');
  await slot('table');
  await p.tap('.drawer button:has-text("New scene")');
  await settle();
  await p.tap('.drawer button.chip:text-is("Dungeon")');
  await settle();
  await p.tap('.drawer button:text-is("Build it")');
  await p.waitForFunction(() => [...window.__ct.store.keys('b:')].length > 100 && document.querySelectorAll('.drawer [title="Refurnish this room"]').length > 2);
  await settle(300);
  bad = await layout();
  assert(!bad.length, `New scene, with a scene and its rooms listed, is laid out cleanly ${bad.join('; ')}`);
  await shot('generate');
  const wallsBefore = JSON.stringify((await keys('w:')).sort()), seedBefore = await p.evaluate(() => window.__ct.store.get('gen').rooms[1].seed);
  await p.locator('.drawer [title="Refurnish this room"]').nth(1).tap();
  await settle(300);
  assert(JSON.stringify((await keys('w:')).sort()) === wallsBefore && await p.evaluate((s) => window.__ct.store.get('gen').rooms[1].seed !== s, seedBefore), 'refurnishing one room leaves every wall where it was');
  // Lock a room, ask for another scene: the locked room is still in it, as it was.
  await p.locator('.drawer [title="Lock this room"]').first().tap();
  await p.waitForSelector('.drawer [title="Locked: unlock this room"]');
  const kept = await p.evaluate(() => { const r = window.__ct.store.get('gen').rooms[0]; return { seed: r.seed, kind: r.kind, lock: r.lock, seedOf: window.__ct.store.get('gen').o.seed }; });
  await p.tap('.drawer button:text-is("Another")');
  await p.waitForFunction((was) => window.__ct.store.get('gen').o.seed !== was, kept.seedOf);
  await settle(300);
  const anew = await p.evaluate(() => window.__ct.store.get('gen').rooms.filter((r) => r.lock).map((r) => ({ seed: r.seed, kind: r.kind })));
  assert(kept.lock === true && anew.length === 1 && anew[0].seed === kept.seed && anew[0].kind === kept.kind && await p.evaluate(() => document.querySelector('.drawer [title="Refurnish this room"]:disabled') !== null),
    `a locked room is kept when another scene is rolled, and its dice are off ${JSON.stringify({ kept, anew })}`);
  await closeDrawer();
  for (let i = 0; i < 3; i++) await undo(); // the scene, the room refurnished, the other scene
  await settle(300);
  assert((await cells()).length === 1 && (await keys('w:')).length === 1 && await get(p, 'gen') === null, 'undo brings back the table from before the scene');
  await p.evaluate(() => window.__ct.store.set([...window.__ct.store.keys('w:')][0], null));

  // ---- Play: measure with one finger; press and hold to ping ----
  await toMode('play');
  await slot('ruler');
  assert(await slots() === 'line,circle,cone,blast,done', `the ruler brings its own dock (${await slots()})`);
  await drag([cx - 90, cy - 70], [cx + 30, cy - 46], 6);
  bad = await layout();
  assert(await p.evaluate(() => window.__ct.board.rulers.has('me')) && (await cells()).length === 1 && !bad.length, `one-finger drag measures (and edits nothing) ${bad.join('; ')}`);
  await shot('ruler');
  await slot('done');
  await touch('touchStart', [[cx + 60, cy - 100]]);
  await p.waitForTimeout(750);
  await touch('touchEnd', []);
  const pg = await p.evaluate(() => ({ pings: window.__ct.board.pings.length, rulers: window.__ct.board.rulers.size, sel: window.__ct.board.selected, tool: window.__ct.board.tool }));
  assert(pg.pings === 1 && !pg.rulers && pg.tool === 'move', `press and hold pings; putting the ruler away takes the line with it ${JSON.stringify(pg)}`);

  // ---- breaking by touch: tap a wall in Play and the dock offers Break; tapping that brings the wall down ----
  const wall = await p.evaluate(([w, h]) => {
    const { board, store } = window.__ct, c = document.querySelector('#c'), t = board.controls.target;
    board.select(null);
    const minis = [...store.keys('m:')].map((k) => store.get(k)), blocks = [...store.keys('b:')].map((k) => k.slice(2).split(',').map(Number));
    for (let r = 0; r < 8; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      const x = Math.floor(t.x) + dx, z = Math.floor(t.z) + dz;
      if ([...minis, ...blocks.map(([bx, , bz]) => ({ x: bx, z: bz }))].some((m) => Math.hypot(m.x - x, m.z - z) < 3)) continue;
      const s = board.ground.position.clone().set(x + 0.5, 0.5, z).project(board.camera), sx = ((s.x + 1) / 2) * c.clientWidth, sy = ((1 - s.y) / 2) * c.clientHeight;
      if (sx < 60 || sx > w - 60 || sy < 80 || sy > h - 40) continue;
      const key = `w:${x},0,${z},n`;
      store.set(key, { i: 'wall' });
      return { key, sx, sy };
    }
    return null;
  }, [w, h]);
  assert(!!wall, 'found a clear spot on screen for a wall');
  await settle();
  await tap([wall.sx, wall.sy]);
  bad = await layout();
  const offer = await p.evaluate(() => {
    const b = document.querySelector('#app .dock [data-slot="break"]'), r = b?.getBoundingClientRect();
    return { key: window.__ct.board.offered, shown: !!b, w: Math.round(r?.width ?? 0), h: Math.round(r?.height ?? 0), on: !!r && Math.min(r.right, innerWidth) - Math.max(r.left, 0) >= 44 && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= 44 }; // (what of it is on screen is a full-size target)
  });
  const named = await p.evaluate(() => { const n = document.querySelector('#app .notice'), b = document.querySelector('#app .dock [data-slot="break"]'); return { says: n.classList.contains('show') ? n.textContent : '', lit: !!b?.classList.contains('on'), floating: !!document.querySelector('#break') }; });
  assert(named.says === 'Stone wall' && named.lit && !named.floating, `a notice names what was tapped, the Break slot is lit, and nothing floats over the table ${JSON.stringify(named)}`);
  assert(offer.key === wall.key && offer.shown && offer.w >= 44 && offer.h >= 44 && offer.on && await slots() === 'break,done' && !bad.length, `tapping a wall in play offers to break it, with a full-size button in the dock ${JSON.stringify(offer)} (${await slots()}) ${bad.join('; ')}`);
  await touch('touchStart', [[wall.sx, wall.sy]]);
  await touch('touchStart', [[wall.sx, wall.sy], [wall.sx + 50, wall.sy + 40]]);
  await touch('touchEnd', [[wall.sx + 50, wall.sy + 40]]);
  await touch('touchEnd', []);
  await settle();
  assert(await p.evaluate((k) => !!window.__ct.store.get(k), wall.key), 'a second finger never breaks anything');
  await shot('break');
  // Done calls the offer off; a tap on the wall makes it again.
  if (await slots() !== 'break,done') await tap([wall.sx, wall.sy]);
  await slot('done');
  assert(await p.evaluate((k) => !!window.__ct.store.get(k) && window.__ct.board.offered === null, wall.key) && await slots() === 'build,dice,ruler,fog,fight,table', `Done lets the wall be, and the dock goes back (${await slots()})`);
  await tap([wall.sx, wall.sy]);
  assert(await p.evaluate((k) => window.__ct.board.offered === k, wall.key), 'tapped again, it is on offer again');
  await slot('break');
  const burst = await p.evaluate((k) => ({ gone: !window.__ct.store.get(k), chunks: window.__ct.board.debris.count, offered: window.__ct.board.offered }), wall.key);
  assert(burst.gone && burst.chunks >= 12 && burst.chunks <= 24 && burst.offered === null && await slots() === 'build,dice,ruler,fog,fight,table', `Break brings the wall down in a burst of debris, and the dock goes back ${JSON.stringify(burst)} (${await slots()})`);
  await p.waitForFunction(() => window.__ct.board.debris.count === 0 && !window.__ct.board.wasBusy, null, { timeout: 8000 * SLOW });
  await undo();
  assert(await p.evaluate((k) => window.__ct.store.get(k)?.i === 'wall' && window.__ct.board.debris.count === 0, wall.key), 'Undo puts the wall back, and the table went idle after the debris');
  await p.evaluate((k) => window.__ct.store.set(k, null), wall.key);

  // ---- shove: More arms it, the next tap on the table says which way, and the mini goes one cell ----
  // The spots to touch: a clear run of cells through the mini, as screen points.
  const lane = () => p.evaluate(([w, h]) => {
    const { board, store } = window.__ct, id = [...store.keys('m:')][0].slice(2), v = store.get(`m:${id}`), c = document.querySelector('#c');
    const at = (x, z) => { const s = board.ground.position.clone().set(x + 0.5, v.y, z + 0.5).project(board.camera); return [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight]; };
    const free = (x, z) => ![...store.keys(`b:${x},`)].some((k) => +k.split(',')[2] === z && +k.split(',')[1] >= v.y);
    for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const pts = [-1, 0, 1, 2, 3].map((i) => [v.x + sx * i, v.z + sz * i]);
      if (pts.every(([x, z]) => free(x, z)) && pts.map(([x, z]) => at(x, z)).every(([x, y]) => x > 30 && x < w - 30 && y > 56 && y < h - 60)) return { id, v, sx, sz, pts: pts.map(([x, z]) => at(x, z)) };
    }
    return null;
  }, [w, h]);
  await p.evaluate((id) => window.__ct.board.focusMini(id), m2.id);
  await settle(900);
  let ln = await lane();
  assert(!!ln, 'there is room on screen to push the mini about');
  await p.evaluate((id) => window.__ct.board.select(id), ln.id);
  await settle();
  await slot('more');
  await p.evaluate(() => document.querySelector('.drawer button[title="Shove"]').scrollIntoView({ block: 'center' }));
  await p.tap('.drawer button[title="Shove"]');
  await settle();
  bad = await layout();
  assert(await p.evaluate((id) => window.__ct.board.shoving === id && window.__ct.ui.drawer.id === null && /which way/.test(document.querySelector('#app .notice').textContent), ln.id) && !bad.length, `Shove in More waits for a direction, and says so ${bad.join('; ')}`);
  await tap(ln.pts[4]);
  const shoved = await p.evaluate((id) => ({ v: window.__ct.store.get(`m:${id}`), armed: window.__ct.board.shoving, sel: window.__ct.board.selected }), ln.id);
  assert(shoved.v.x === ln.v.x + ln.sx && shoved.v.z === ln.v.z + ln.sz && !shoved.armed && shoved.sel === ln.id && await slots() === 'hp,hide,more,done', `a tap on the table shoves the mini one cell that way ${JSON.stringify(shoved)}`);

  // ---- blast: the circle template of the ruler, then Blast. Next to the centre, the mini is thrown and floored; one undo ----
  await slot('done');
  ln = await lane();
  assert(!!ln, 'and still room for a blast');
  await slot('ruler');
  await slot('circle');
  assert(await p.evaluate(() => document.querySelector('#app .dock [data-slot="blast"]').getAttribute('aria-disabled') === 'true'), 'Blast waits for a circle to be drawn');
  const [from, , to] = ln.pts; // centre one cell behind the mini, two cells of radius
  await drag(from, to, 6);
  bad = await layout();
  assert(await p.evaluate(() => document.querySelector('#app .dock [data-slot="blast"]').getAttribute('aria-disabled') !== 'true'), 'with a circle on the table, Blast is live');
  await slot('blast');
  const blown = await p.evaluate((id) => window.__ct.store.get(`m:${id}`), ln.id);
  const went = (blown.x - ln.v.x) * ln.sx + (blown.z - ln.v.z) * ln.sz;
  assert(went >= 1 && went <= 4 && blown.d === true && [blown.x, blown.y, blown.z].every(Number.isInteger) && !bad.length, `the GM's blast throws the mini outward and floors it (${went} cells) ${bad.join('; ')}`);
  await undo();
  const unblown = await p.evaluate((id) => window.__ct.store.get(`m:${id}`), ln.id);
  assert(unblown.x === ln.v.x && unblown.z === ln.v.z && !unblown.d, 'one undo takes the whole blast back');
  await slot('done');


  // ---- drawers and the table ----
  // (e2e.mjs 1384–1410: the old Boards and Atmosphere sheets, their peek height and the page pushed into a sheet are gone.
  // A drawer has no heights to step through: a touch on the table puts it away, unless it is one that stays up for play.)
  /** Somewhere on the bare table, well clear of the chrome and of the figures, nearest to `want` (the middle of the screen if not said). */
  const bareSpot = (want = null) => p.evaluate(([w, h, want]) => {
    const { board } = window.__ct, minis = [...board.minis.keys()].map((id) => board.spotOf(id)).filter(Boolean);
    const clear = (x, y) => [[0, 0], [-40, 0], [40, 0], [0, -40], [0, 40]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.id === 'c') && minis.every((s) => Math.hypot(s.x - x, s.y - y) > 70);
    const list = [];
    for (let y = 90; y < h - 50; y += 10) for (let x = 50; x < w - 50; x += 10) if (clear(x, y)) list.push([x, y]);
    const [tx, ty] = want ?? [w / 2, h / 2];
    return list.sort((a, b) => Math.hypot(a[0] - tx, a[1] - ty) - Math.hypot(b[0] - tx, b[1] - ty))[0] ?? null;
  }, [V.width, V.height, want]);
  await slot('dice');
  bad = await layout();
  const half = await p.evaluate(() => { const r = document.querySelector('#app .drawer').getBoundingClientRect(), d = document.querySelector('#app .dock').getBoundingClientRect(); return 1 - (r.width * r.height + d.width * d.height) / (innerWidth * innerHeight); });
  await tap(await bareSpot());
  const away = (await st()).drawer;
  await slot('fight');
  await tap(await bareSpot());
  assert(half >= 0.45 && away === null && (await st()).drawer === 'fight' && !bad.length, `a drawer leaves the table most of the screen (${Math.round(half * 100)}%); a touch on the table puts it away, except one that stays up for play ${JSON.stringify({ away, stays: (await st()).drawer })} ${bad.join('; ')}`);
  await closeDrawer();

  // Boards, by touch: a new one to prepare alone, named, looked away from and deleted — asked in the drawer, never in a dialog.
  await slot('table');
  await p.tap('.drawer button:has-text("New board")');
  await p.waitForFunction(() => window.__ct.session.boardList().length === 2 && window.__ct.session.here() !== '');
  await settle(300);
  bad = await layout();
  const fresh = { here: await p.evaluate(() => window.__ct.session.here()), blocks: (await cells()).length, minis: await count(p, 'm:'), players: await p.evaluate(() => window.__ct.session.activeBoard()) };
  await shot('boards');
  await p.locator('.drawer input[aria-label="Board name"]').nth(1).fill('Cellar');
  await p.keyboard.press('Enter');
  await p.evaluate(() => document.activeElement?.blur());
  await p.waitForFunction(() => window.__ct.session.boardList()[1].n === 'Cellar');
  await p.tap('.drawer button[title^="Look at it yourself"]');
  await p.waitForFunction(() => window.__ct.session.here() === '');
  await settle(300);
  assert(fresh.here !== '' && fresh.blocks === 0 && fresh.minis === 0 && fresh.players === '' && (await cells()).length === 1 && !bad.length, `a new board is empty and the GM's alone to prepare; it is named in the drawer, and the first board is as it was ${JSON.stringify(fresh)} ${bad.join('; ')}`);
  await p.tap('.drawer button[title="Delete this board"]');
  await p.waitForSelector('.drawer button:has-text("Keep it")');
  bad = await layout();
  await p.tap('.drawer button:has-text("Keep it")');
  await settle();
  const keptBoard = await p.evaluate(() => window.__ct.session.boardList().length);
  await p.tap('.drawer button[title="Delete this board"]');
  await p.tap('.drawer button:has-text("Delete “Cellar”")');
  await p.waitForFunction(() => window.__ct.session.boardList().length === 1);
  assert(keptBoard === 2 && !bad.length, `deleting a board asks first, in the drawer, with full-size answers ${bad.join('; ')}`);
  await closeDrawer();

  // ---- Prep: full-screen pages with a title bar and Back; the phone's own back button works too ----
  await slot('table');
  const rows = await p.evaluate(() => [...document.querySelectorAll('.drawer .rowlink b')].map((b) => b.textContent));
  await p.tap('.drawer .rowlink:has-text("Theme")');
  await p.waitForSelector('.card[data-theme="pirate"]');
  await settle(300);
  const page = await p.evaluate(() => ({ title: document.querySelector('#prepTitle').textContent, app: getComputedStyle(document.querySelector('#app')).display, shown: !document.querySelector('#prepPages').hidden, focus: document.activeElement?.id }));
  assert(rows.join() === 'Theme,Around the table,Packs,Import,Rules,Sound' && page.title === 'Theme' && page.app === 'none' && page.shown && page.focus === 'prepTitle', `Table lists the pages for getting a table ready, and one opens full-screen, in place of the dock ${JSON.stringify({ rows, page })}`);
  await p.tap('.card[data-theme="pirate"]');
  await p.waitForFunction(() => window.__ct.store.get('at:theme')?.id === 'pirate' && document.querySelector('.card.on')?.dataset.theme === 'pirate');
  bad = await layout();
  await shot('prep-theme');
  assert(await p.evaluate(() => document.querySelectorAll('.card').length >= 4) && !bad.length, `the Theme page is a gallery, and a card picks a theme ${bad.join('; ')}`);
  await p.goBack();
  await p.waitForFunction(() => document.querySelector('#prepTitle').textContent === 'Prep');
  await settle(300);
  bad = await layout();
  const prep = await p.evaluate(() => ({ rows: [...document.querySelectorAll('.prepRow b')].map((b) => b.textContent), now: document.querySelector('.prepRow[data-page="theme"] em')?.textContent, focus: document.activeElement?.id }));
  assert(prep.rows.join() === 'Theme,Around the table,Packs,Import,Rules,Sound' && /Pirates/.test(prep.now ?? '') && prep.focus === 'prepTitle' && !bad.length, `Back from a page is the list of pages, which says what the table has ${JSON.stringify(prep)} ${bad.join('; ')}`);
  await shot('prep');
  await p.tap('.prepRow[data-page="packs"]');
  await p.waitForFunction(() => document.querySelector('#prepTitle').textContent === 'Packs');
  bad = await layout();
  await p.tap('#prepPageBack');
  await p.waitForFunction(() => document.querySelector('#prepTitle').textContent === 'Prep');
  await p.goBack();
  await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
  await settle(300);
  bad.push(...await layout());
  assert(await p.evaluate(() => !window.__ct.ui.prep.isOpen && getComputedStyle(document.querySelector('#app')).display !== 'none' && location.hash.includes('room=')) && await slots() === 'build,dice,ruler,fog,fight,table' && !bad.length, `Back walks out of Prep a page at a time, by the button and by the phone's own, and the table is as it was ${bad.join('; ')}`);
  // A theme puts its own shelf at the front of the library (e2e.mjs 1086–1100: it was picked in the old Atmosphere sheet).
  await slot('build');
  await slot('place');
  if ((await st()).drawer !== 'pieces') await slot('hand');
  bad = await layout();
  const mine = await p.evaluate(() => {
    const heads = [...document.querySelectorAll('.drawer h3')], first = heads.find((x) => !/^(Favourites|Recent)$/.test(x.textContent)), own = [];
    for (let e = first?.nextElementSibling; e && e.tagName !== 'H3'; e = e.nextElementSibling) own.push(e.title);
    return { shelf: first?.textContent, palm: own.includes('Palm'), crew: own.includes('Pirate') };
  });
  assert(/Pirates/.test(mine.shelf ?? '') && mine.palm && mine.crew && !bad.length, `a theme picked by touch puts its own shelf first in the library ${JSON.stringify(mine)} ${bad.join('; ')}`);
  await shot('theme-shelf');
  await toMode('play');
  await p.evaluate(() => window.__ct.ui.prep.open('theme'));
  await p.waitForSelector('.card.on[data-theme="pirate"]');
  await p.tap('.card[data-theme="pirate"]');
  await p.waitForFunction(() => window.__ct.store.get('at:theme') === '' && !document.querySelector('.card.on'));
  assert(true, 'tapping the card again lets go of the theme');
  await p.evaluate(() => { window.__ct.ui.prep.close(); const s = window.__ct.store; s.set('at:amb', 'off'); s.set('set:amb', 'off'); });
  await p.waitForFunction(() => document.querySelector('#prepPages').hidden);

  // ---- Rules: pick a system, then the character sheet the app draws from it ----
  {
    const fitsOn = (sel) => p.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.width > 200 && r.top >= 0 && r.bottom <= innerHeight + 0.5 && r.left >= 0 && r.right <= innerWidth + 0.5; }, sel);
    const piece = () => p.evaluate((id) => window.__ct.store.get(`m:${id}`), m2.id);
    const openSheet = async () => {
      await toMode('play');
      await p.evaluate((id) => window.__ct.board.select(id), m2.id);
      await settle();
      await slot('sheet');
      await p.waitForSelector('#sheet:not(.closed)');
      await settle(300);
    };
    await slot('table');
    await p.tap('.drawer .rowlink:has-text("Rules")');
    await p.waitForSelector('#prepBody.picker button:nth-child(4)');
    await settle(300);
    bad = await layout();
    assert(await fitsOn('#prepPages') && await p.evaluate(() => document.querySelector('#prepTitle').textContent === 'Rules') && !bad.length, `the Rules page opens on screen ${bad.join('; ')}`);
    await shot('rules');
    await p.tap('#prepBody button:has-text("Lantern d20")');
    await p.waitForFunction(() => document.body.classList.contains('sys') && document.querySelector('#prepBody button.on')?.textContent.startsWith('Lantern d20'));
    await p.tap('#prepPageBack');
    await p.tap('#prepPageBack');
    await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
    await p.evaluate((id) => window.__ct.board.select(id), m2.id);
    await settle();
    assert(await slots() === 'hp,conditions,hide,sheet,more,done', `with rules on the table a figure's dock has its sheet and its conditions (${await slots()})`);
    await slot('sheet');
    await p.waitForSelector('#sheet:not(.closed)');
    await settle(300);
    bad = await layout();
    assert(await fitsOn('#sheet') && !bad.length && await p.evaluate(() => document.querySelectorAll('#sheet .frow').length > 12 && window.__ct.ui.drawer.id === null), `character sheet opens on screen, drawn from the schema ${bad.join('; ')}`);
    await shot('charsheet');
    await p.tap('#sheet [title="More Strength"]');
    await p.tap('#sheet [title="More Strength"]');
    await p.tap('#sheet [data-cond="prone"]');
    await p.fill('#sheet [data-stat="hp.max"]', '12');
    await p.evaluate(() => document.activeElement.blur());
    await settle();
    const v = await piece();
    assert(v.sv.str === 12 && v.cn.join() === 'prone' && v.mhp === 12 && await p.evaluate(() => /d20\+1/.test(document.querySelector('#sheet [data-roll="str"]').textContent)), `steppers, conditions and inputs edit the piece by touch ${JSON.stringify(v.sv)}`);
    await p.evaluate(() => document.querySelector('#sheet .rolls').scrollIntoView({ block: 'end' }));
    bad = await layout();
    assert(!bad.length, `the rolls of the sheet are full-size targets ${bad.join('; ')}`);
    await shot('charsheet-rolls');
    await p.tap('#sheet [data-mode="adv"]');
    await p.tap('#sheet [data-roll="attack"]');
    await settle();
    const asked = await p.evaluate(() => ({ hand: window.__ct.board.hand.join(), sheet: document.querySelector('#sheet').classList.contains('closed'), drawer: window.__ct.ui.drawer.id }));
    assert(asked.hand === 'd20,d20' && asked.sheet && asked.drawer === null, `a roll from the sheet puts its dice in the hand and gets out of the way ${JSON.stringify(asked)}`);
    await toMode('play');
    assert(await p.evaluate(() => document.querySelector('#app .dock [data-slot="dice"]')?.dataset.n === '2'), 'and the Dice slot says how many are in the hand');
    const [hx, hy] = await bareSpot();
    await touch('touchStart', [[hx, hy]]);
    await p.waitForFunction(() => window.__ct.board.dice.held);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[hx + i * 10, hy - i * 6]]); await p.waitForTimeout(16); }
    await touch('touchEnd', []);
    assert(await said(/Attack 2d20kh1\+3: \d+ \[/), 'the thrown dice are read by the rules: advantage keeps the higher');
    // A very different game, same app: three hearts and one die.
    await p.evaluate(() => window.__ct.ui.prep.open('rules'));
    await p.tap('#prepBody button:has-text("Three Hearts")');
    await p.waitForFunction(() => window.__ct.session.system()?.id === 'three-hearts');
    await p.evaluate(() => window.__ct.ui.prep.close());
    await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
    await p.evaluate((id) => { const { store } = window.__ct; store.set(`m:${id}`, { ...store.get(`m:${id}`), hp: 3 }); }, m2.id);
    await openSheet();
    await p.tap('#sheet [title="Less Hearts"]');
    await settle();
    bad = await layout();
    const hearts = await p.evaluate((id) => { const { board, store } = window.__ct; return { hp: store.get(`m:${id}`).hp, sig: board.minis.get(id).sig }; }, m2.id);
    assert(await fitsOn('#sheet') && !bad.length && hearts.hp === 2 && hearts.sig.includes('|2|3|'), `another system redraws the sheet; hearts are the piece's bar ${JSON.stringify(hearts)} ${bad.join('; ')}`);
    await shot('hearts');
    await p.tap('#sheet [data-close]');
    await toMode('play');
    await slot('dice');
    const tray = await p.evaluate(() => [...document.querySelectorAll('.drawer .dice button:not([title="Put the dice back"])')].map((b) => b.textContent));
    assert(tray.join() === 'd6', `and the dice tray offers the dice that game uses (${tray})`);
    await closeDrawer();
    // A system with scripts asks first, with buttons a thumb can hit.
    await p.evaluate(() => window.__ct.ui.prep.open('rules'));
    await p.tap('#prepBody button:has-text("Hard Knocks")');
    await p.waitForSelector('#prepBody [data-scripts="later"]');
    await p.evaluate(() => document.querySelector('#prepBody .scriptask').scrollIntoView({ block: 'end' }));
    bad = await layout();
    const asks = await p.evaluate(() => [...document.querySelectorAll('#prepBody [data-scripts]')].map((e) => { const r = e.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
    assert(await fitsOn('#prepPages') && !bad.length && asks.length === 2 && asks.every((n) => n >= 44), `the question about a system's scripts fits a phone, with full-size targets ${asks} ${bad.join('; ')}`);
    await shot('scripts');
    await p.tap('#prepBody [data-scripts="later"]');
    await p.waitForSelector('#prepBody [data-scripts="allow"]');
    await p.evaluate(() => document.querySelector('#prepBody').firstElementChild.scrollIntoView());
    await p.tap('#prepBody button:has-text("No rules")');
    await p.waitForFunction(() => !document.body.classList.contains('sys'));
    await p.evaluate(() => window.__ct.ui.prep.close());
    await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
    await slot('dice');
    assert(await p.evaluate(() => document.querySelectorAll('.drawer .dice button:not([title="Put the dice back"])').length === 8), 'with no rules the tray has every die again');
    await closeDrawer();
    await p.waitForFunction(() => window.__ct.board.dice.playing.length === 0, null, { timeout: 60000 * SLOW }); // the thrown dice are picked up again
  }

  // ---- Prep → Sound: the table's own sounds, made and played by touch (src/sounds.ts, ui/soundPage.ts) ----
  await p.evaluate(() => window.__ct.store.set('set:blossom', [])); // no file servers here: files stay on the device
  await slot('table');
  await p.tap('.drawer .rowlink:has-text("Sound")');
  await p.waitForSelector('[data-mix="rain"]');
  bad = await layout();
  await shot('sound-empty');
  // The mixer: two layers, heard on this device, named and saved.
  await p.tap('[data-mix="rain"]');
  await p.tap('[data-mix="heart"]');
  await p.fill('[data-layer="heart"] input[aria-label$="volume"]', '0.8');
  await p.tap('[data-listen]');
  await p.waitForFunction(() => window.__ct.sound.playing === 'trial');
  await p.fill('#sndMixName', 'Storm');
  bad.push(...await layout());
  await p.evaluate(() => document.querySelector('[data-save]').scrollIntoView({ block: 'end' }));
  await shot('sound-mixer');
  await p.tap('[data-save]');
  await p.waitForFunction(() => window.__ct.sounds.list().length === 1 && document.querySelector('.sndRow b')?.textContent === 'Storm' && window.__ct.sound.playing !== 'trial');
  const storm = await p.evaluate(() => { const [id, s] = window.__ct.sounds.list()[0]; return { id, mix: s.mix.map((m) => m.id).join(), layers: s.scape.layers.length, patterns: s.scape.patterns.length }; });
  assert(storm.mix === 'rain,heart' && storm.layers === 2 && storm.patterns === 1 && !bad.length, `a soundscape mixed on the phone is saved to the table as a recipe ${JSON.stringify(storm)} ${bad.join('; ')}`);
  // An effect from a file: named, tried and added, with the file kept on this device (no server here).
  await chooseFile(p, '[data-add="effect"]', { name: 'door_slam.wav', mimeType: 'audio/wav', buffer: wavFile(0.4) }, true);
  await p.waitForSelector('[data-draft="effect"]');
  bad = await layout();
  const draft = await p.evaluate(() => ({ name: document.querySelector('#sndDraftName').value, meta: document.querySelector('[data-draft] small').textContent }));
  await p.evaluate(() => document.querySelector('[data-done]').scrollIntoView({ block: 'end' }));
  await shot('sound-draft');
  await p.tap('[data-try]');
  await p.tap('[data-done]');
  await p.waitForFunction(() => window.__ct.sounds.board().length === 1 && !document.querySelector('[data-draft]'));
  assert(draft.name === 'door slam' && /WAV · 0\.4 s · 6 KB/.test(draft.meta) && !bad.length && await p.evaluate(() => /no file servers/.test(document.querySelector('.sndPart .sndMsg')?.textContent ?? '')),
    `an effect is added from a file by touch, and the page says where the file is ${JSON.stringify(draft)} ${bad.join('; ')}`);
  // The list: a row opens to its options; "use here" plays it on this board; Back ends whatever was being tried.
  await p.tap(`.sndRow[data-snd="${storm.id}"] .sndName`);
  await p.waitForSelector('.sndRow.open [data-remove]');
  bad = await layout();
  await p.evaluate(() => document.querySelector('#prepBody').scrollTo(0, 0));
  await shot('sound');
  await p.tap(`.sndRow[data-snd="${storm.id}"] .sndPlay`);
  await p.waitForFunction(() => window.__ct.sound.playing === 'trial');
  await p.tap(`[data-use="${storm.id}"]`);
  await p.waitForFunction((id) => window.__ct.store.get('at:amb') === `t:${id}` && document.querySelector(`[data-use="${id}"]`).classList.contains('on'), storm.id);
  await p.goBack();
  await p.goBack();
  await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
  assert(await ok(p, (id) => window.__ct.sound.playing === `t:${id}`, storm.id) && !bad.length, `the Sound page lists the table's sounds; one is put on this board, and leaving the page ends the trial ${bad.join('; ')}`);
  // The soundboard: a row of full-size buttons in the GM's Menu (This scene), next to the table's soundscape among the choices.
  await slot('table');
  await p.evaluate(() => document.querySelector('.drawer [data-sfx]').scrollIntoView({ block: 'center' }));
  bad = await layout();
  const quick = await p.evaluate(() => ({ scape: [...document.querySelectorAll('.drawer button.chip')].some((b) => b.textContent === 'Storm' && b.classList.contains('on')), board: [...document.querySelectorAll('.drawer [data-sfx]')].map((b) => b.textContent), heard: window.__ct.sound.effects }));
  await p.tap('.drawer [data-sfx]');
  await shot('soundboard');
  assert(quick.scape && quick.board.join() === 'door slam' && await ok(p, (n) => window.__ct.sound.effects > n, quick.heard) && !bad.length,
    `the soundboard is a row of buttons in the Menu, and a tap plays the effect ${JSON.stringify(quick)} ${bad.join('; ')}`);
  await p.tap('.drawer button.chip:text-is("Silence")');
  await p.waitForFunction(() => window.__ct.store.get('at:amb') === 'off');
  assert(true, 'and Silence is one tap away');
  await closeDrawer();

  // ---- Make your own theme: one panel with tabs, and the table still in view and in hand ----
  await slot('table');
  await p.tap('.drawer .rowlink:has-text("Theme")');
  await p.tap('[data-edit="pirate"]');
  await p.waitForSelector('#ted');
  await settle();
  bad = [];
  const tedShot = async (name) => { await settle(); bad.push(...(await layout()).map((x) => `${name}: ${x}`)); await shot(`theme-${name}`); };
  for (const tab of ['look', 'sound', 'pieces', 'dice', 'gen', 'about']) {
    await p.tap(`#tedTabs [data-tab="${tab}"]`);
    await tedShot(tab);
    if (tab === 'look') { await p.tap('#ted [data-colour="sun"]'); await tedShot('look-colour'); await p.tap('#ted [data-swatch="#ffc46b"]'); await p.tap('#ted [data-haze]'); await tedShot('look-haze'); }
    if (tab === 'pieces') { await p.tap('.tedStrip[data-shelf="props"] .tile:nth-child(2)'); await tedShot('pieces-picked'); await p.tap('#ted [data-move="-1"]'); }
    if (tab === 'dice') { await p.tap('#ted [data-colour="ink"]'); await tedShot('dice-colour'); }
    if (tab === 'about') { await p.tap('#ted [data-act="share"]'); await tedShot('about-share'); await p.tap('#ted [data-act="import"]'); await tedShot('about-import'); await p.tap('#ted [data-act="save"]'); await tedShot('about-saved'); }
  }
  await settle(500); // (the editor writes the theme at most every 300 ms)
  const panel = await p.evaluate(() => {
    const r = document.querySelector('#ted').getBoundingClientRect(), d = document.querySelector('#tedDo').getBoundingClientRect(), t = window.__ct.store.get('at:theme');
    const bar = Math.round(document.querySelector('#prepBar').getBoundingClientRect().bottom), i = window.__ct.board.inset;
    return { inset: `${i.bottom},${i.right}`, covers: r.left > innerWidth * 0.2 ? `${-bar},${Math.round(innerWidth - r.left)}` : `${Math.round(innerHeight - r.top) - bar},0`, top: Math.min(r.top, d.top) / innerHeight, left: r.left / innerWidth, tabs: document.querySelectorAll('#tedTabs [role="tab"]').length, sun: t.mood.light.sun, fog: t.mood.fog ?? null, first: t.pieces.props[0], saved: JSON.parse(localStorage.getItem('cottontale:themes')).length };
  });
  assert(!bad.length, `every tab of the theme editor is laid out cleanly ${bad.join('; ')}`);
  const near = (a, b) => a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) <= 12); // (the panel's width shifts a few pixels from tab to tab; the editor measures it as a tab opens)
  assert(near(panel.inset, panel.covers), `and the table shows in the middle of what the panel leaves, edits and all (the board is told ${panel.inset}; the panel covers ${panel.covers})`);
  assert(panel.tabs === 6 && panel.sun === '#ffc46b' && panel.fog?.near === 20 && panel.first === 'rock' && panel.saved === 1 && (tall ? panel.top > 0.4 && panel.left < 0.1 : panel.left > 0.4),
    `the editor is one panel that leaves the table in view (${tall ? 'under' : 'beside'} it), and its controls work by touch ${JSON.stringify(panel)}`);
  // The table is still the table: one finger looks around, two zoom, and neither edits anything.
  // (Somewhere on the visible table that is not a figure: a finger on a figure would move it, as in Play.)
  const [tx, ty] = await p.evaluate(([w, h, tall]) => {
    const { board } = window.__ct, spots = [...board.minis.keys()].map((id) => board.spotOf(id)).filter(Boolean);
    const tries = tall ? [0.2, 0.5, 0.8].flatMap((x) => [0.2, 0.28, 0.36].map((y) => [w * x, h * y])) : [0.1, 0.22, 0.34].flatMap((x) => [0.35, 0.55, 0.75].map((y) => [w * x, h * y]));
    const far = (q) => Math.min(...spots.map((s) => Math.hypot(s.x - q[0], s.y - q[1])), 1e6);
    return tries.sort((a, b) => far(b) - far(a))[0];
  }, [V.width, V.height, tall]);
  const camAt = () => p.evaluate(() => window.__ct.board.camera.position.toArray().map((v) => Math.round(v * 100) / 100).join());
  const edits = () => p.evaluate(() => [...window.__ct.store.keys('b:'), ...window.__ct.store.keys('m:')].map((k) => k + JSON.stringify(window.__ct.store.get(k))).join());
  const [cam0, dist0, edits0] = [await camAt(), await camDist(), await edits()];
  await touch('touchStart', [[tx, ty]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[tx + i * 9, ty + i * 2]]); await p.waitForTimeout(16); }
  await touch('touchEnd', []);
  await settle();
  const cam1 = await camAt();
  await touch('touchStart', [[tx - 20, ty]]);
  await touch('touchStart', [[tx - 20, ty], [tx + 20, ty]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[tx - 20 - i * 8, ty], [tx + 20 + i * 8, ty]]); await p.waitForTimeout(16); }
  await touch('touchEnd', [[tx + 84, ty]]);
  await touch('touchEnd', []);
  await settle();
  const dist1 = await camDist();
  assert(cam1 !== cam0 && dist1 < dist0 - 0.3 && await edits() === edits0 && await p.evaluate(() => !!document.querySelector('#ted')), `with the editor open a one-finger drag on the table turns the camera and a pinch zooms it (${cam0} → ${cam1}, ${dist0.toFixed(1)} → ${dist1.toFixed(1)})`);
  // Adding pieces is a page of its own, with search; Back returns to the panel.
  await p.tap('#tedTabs [data-tab="pieces"]');
  await p.tap('#ted [data-add="minis"]');
  await p.waitForSelector('#tedGrid');
  await p.fill('#tedQ', 'drag');
  await p.tap('#tedGrid [data-piece="dragon"]');
  bad = await layout();
  await shot('theme-pick');
  await p.goBack();
  await p.waitForSelector('#ted');
  await p.waitForFunction(() => window.__ct.store.get('at:theme')?.pieces.minis.at(-1) === 'dragon' && !!document.querySelector('.tedStrip[data-shelf="minis"] [data-piece="dragon"]'));
  await p.goBack();
  await p.waitForSelector('.cards[data-group="mine"] .card.on');
  await p.tap('[data-rename]');
  await settle();
  bad.push(...await layout());
  await p.fill('.cardBox input', 'Salt and rum');
  await p.tap('.cardBox [data-yes]');
  await p.waitForFunction(() => document.querySelector('.cards[data-group="mine"] .card b')?.textContent === 'Salt and rum' && window.__ct.store.get('at:theme')?.name === 'Salt and rum');
  await p.tap('[data-remove]');
  await settle();
  bad.push(...await layout());
  await shot('theme-mine');
  const askedFirst = await p.evaluate(() => !!document.querySelector('.cardBox [data-yes]') && JSON.parse(localStorage.getItem('cottontale:themes')).length === 1);
  await p.tap('.cardBox button:has-text("Keep")');
  assert(askedFirst && !bad.length && await p.evaluate(() => JSON.parse(localStorage.getItem('cottontale:themes'))[0].pieces.minis.at(-1) === 'dragon'), `pieces are added from a page of the library; a theme of one's own is renamed in the gallery, and removing it asks in the page ${bad.join('; ')}`);
  await p.evaluate(() => { window.__ct.ui.prep.close(); const s = window.__ct.store; s.set('at:theme', ''); for (const [k, v] of [['sky', 'day'], ['season', 'summer'], ['glow', 1], ['amb', 'off']]) s.set(`at:${k}`, v); });
  await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
  const back = await ok(p, (rest) => { const i = window.__ct.board.inset; return `${i.bottom},${i.right}` === rest; }, atRest, 5000);
  assert(back, `back at the table, its middle is the middle of what the dock leaves again (${await insetOf()}, at rest ${atRest})`);
  await toMode('play');

  // ---- dice by touch: held under a finger, let go by a second one, thrown by a flick ----
  // (e2e.mjs 1650–1654: the Dice drawer's own layout is "play, dice" in e2e-shell.mjs; here it is measured with dice in the hand.)
  await slot('dice');
  for (let i = 0; i < 3; i++) await p.tap('.drawer .dice button:text-is("d6")');
  await settle();
  bad = await layout();
  assert(await p.evaluate(() => document.querySelector('#app .dock [data-slot="dice"]').dataset.n === '3' && /3d6 in hand/.test(document.querySelector('.drawer').textContent)) && !bad.length, `a hand of three dice is shown on the Dice slot ${bad.join('; ')}`);
  await shot('dice-hand');
  // Second finger while holding: dice go back to the hand, nothing is thrown.
  const [fx, fy] = await bareSpot();
  await touch('touchStart', [[fx, fy]]);
  await touch('touchStart', [[fx, fy], [fx + 80, fy]]);
  await touch('touchEnd', []);
  await settle();
  const let2 = await p.evaluate(() => { const { board } = window.__ct; return { held: !!board.dice.held, playing: board.dice.playing.length, hand: board.hand.length }; });
  assert(!let2.held && let2.playing === 0 && let2.hand === 3, `a second finger cancels the hold without throwing ${JSON.stringify(let2)}`);
  // Hold with one finger (the drawer gets out of the way), flick, release.
  await slot('dice');
  const [gx, gy] = await bareSpot();
  await touch('touchStart', [[gx - 30, gy]]);
  if (!await ok(p, () => window.__ct.board.dice.held && window.__ct.ui.drawer.id === null, undefined, 8000)) {
    // Say what was under the finger and what the table thought it was doing.
    const seen = await p.evaluate(([x, y]) => {
      const e = document.elementFromPoint(x, y), { board, ui } = window.__ct;
      return { under: `${e?.tagName}#${e?.id}.${e?.className}`, held: !!board.dice.held, hand: board.hand.length, drawer: ui.drawer.id, selected: board.selected, tool: board.tool, prep: ui.prep.isOpen, aimed: !!board.aimed, shoving: board.shoving ?? null, boulder: !!board.boulderArmed };
    }, [gx - 30, gy]);
    assert(false, `a finger on the table holds the dice and the drawer gets out of the way ${JSON.stringify(seen)}`);
  }
  await shot('dice-held');
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[gx - 30 + i * 10, gy - i * 6]]); await p.waitForTimeout(16); }
  await touch('touchEnd', []);
  await p.waitForFunction(() => window.__ct.board.dice.playing.length === 1 && !window.__ct.board.dice.held);
  await p.waitForTimeout(500);
  await shot('dice-air');
  assert(await said(/rolled 3d6/), 'the throw is read and said in the log');
  const onScreen = await p.evaluate(() => {
    const { board } = window.__ct;
    return board.dice.playing[0].meshes.slice(0, 3).every((m) => { const v = m.position.clone().project(board.camera); return Math.abs(v.x) < 1 && Math.abs(v.y) < 1; });
  });
  assert(onScreen && (await cells()).length === 1, 'flung dice come to rest in view, and the throw edits nothing');
  await shot('dice');

  // Phone extras: a coin in the tray, shake to throw, and the throw is felt.
  await p.context().grantPermissions(['accelerometer', 'gyroscope']).catch(() => {}); // a headless browser cannot show the prompt
  const shakeIt = () => p.evaluate(() => {
    for (const y of [22, 22, 22, -22, -22, -22]) dispatchEvent(new DeviceMotionEvent('devicemotion', { acceleration: { x: 0, y, z: 0 }, interval: 16 }));
  });
  await shakeIt();
  await settle();
  assert(await p.evaluate(() => !window.__ct.board.dice.held), 'shaking with an empty hand throws nothing');
  await slot('dice');
  bad = await layout();
  const small = await p.evaluate(() => ['.drawer button[title="Shake the phone to throw"]', '.drawer .dice button:first-child'].filter((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return !r || r.width < 44 || r.height < 44; }));
  assert(!small.length && !bad.length, `coin and shake buttons are finger-sized ${small.join(' ')} ${bad.join('; ')}`);
  // Where the browser wants asking before it shares its motion sensor, shaking starts off: switch it on by touch.
  if (!(await p.evaluate(() => document.querySelector('.drawer button[title="Shake the phone to throw"]').classList.contains('on')))) await p.tap('.drawer button[title="Shake the phone to throw"]');
  await p.tap('.drawer .dice button:text-is("coin")');
  await settle();
  assert(await p.evaluate(() => window.__ct.board.hand.join() === 'd2' && /1d2 in hand/.test(document.querySelector('.drawer').textContent) && document.querySelector('.drawer button[title="Shake the phone to throw"]').classList.contains('on')), 'a coin goes in the hand, with shaking switched on');
  const vib0 = await p.evaluate(() => window.__vib.length);
  await shakeIt();
  await p.waitForFunction(() => { const d = window.__ct.board.dice.playing; return d.length > 0 && d[d.length - 1].kinds.join() === 'd2' && !window.__ct.board.hand.length; });
  const flipped = await p.evaluate(() => ({ drawer: window.__ct.ui.drawer.id, hand: window.__ct.board.hand.length }));
  assert(await said(/rolled 1d2: (Heads|Tails)/), 'a shake flips the coin, and the log says how it fell');
  const tossed = await p.evaluate(() => {
    const { board } = window.__ct, last = board.dice.playing[board.dice.playing.length - 1];
    const v = last.meshes[0].position.clone().project(board.camera);
    return { kind: last.kinds.join(), seen: Math.abs(v.x) < 1 && Math.abs(v.y) < 1, vib: window.__vib.length };
  });
  assert(tossed.kind === 'd2' && tossed.seen && !flipped.hand && flipped.drawer === null && (await cells()).length === 1, `a shake flips the coin into view, once, the drawer out of the way, and edits nothing ${JSON.stringify({ tossed, flipped })}`);
  assert(tossed.vib > vib0, `the thrower feels the throw (${tossed.vib - vib0} buzzes)`);
  // Switched off, a shake does nothing; the touch throw is untouched by all this.
  await slot('dice');
  await p.tap('.drawer button[title="Shake the phone to throw"]');
  await p.tap('.drawer .dice button:text-is("coin")');
  await shakeIt();
  await settle();
  assert(await p.evaluate(() => window.__ct.board.hand.length === 1 && !window.__ct.board.dice.held && !document.querySelector('.drawer button[title="Shake the phone to throw"]').classList.contains('on')), 'with shaking switched off the coin stays in the hand');
  await p.tap('.drawer .dice button[title="Put the dice back"]');
  await settle();
  assert(await p.evaluate(() => window.__ct.board.hand.length === 0), 'and the dice go back in one tap');
  await closeDrawer();

  // ---- this device's switches, in Table: each a full-size chip that says how it stands ----
  /** Tap a switch of the Table drawer; what it says afterwards, and how big it is. */
  const flip = async (name) => {
    if ((await st()).drawer !== 'table') await slot('table');
    await p.tap(`.drawer button:has-text("${name}")`);
    await settle();
    const b = await p.evaluate((name) => { const el = [...document.querySelectorAll('.drawer button')].find((x) => x.textContent.startsWith(name)), r = el.getBoundingClientRect(); return { text: el.textContent, h: r.height, w: r.width }; }, name);
    await closeDrawer();
    return b;
  };
  // Vibration: switched off, nothing buzzes — not the switch itself, and not a blast.
  const buzzes = () => p.evaluate(() => window.__vib.filter((x) => x !== 0).length);
  const felt0 = await buzzes();
  const quiet = await flip('Vibration'), stored = await p.evaluate(() => localStorage.getItem('cottontale:haptics'));
  await p.evaluate((id) => window.__ct.board.focusMini(id), m2.id);
  await settle(900);
  ln = await lane();
  assert(!!ln, '(room on screen for another blast)');
  await slot('ruler');
  await slot('circle');
  await drag(ln.pts[0], ln.pts[2], 6);
  await slot('blast');
  const thrown = await p.evaluate((id) => window.__ct.store.get(`m:${id}`).d === true, ln.id);
  await undo();
  await slot('done');
  const felt1 = await buzzes();
  const loud = await flip('Vibration');
  assert(/Vibration: off/.test(quiet.text) && quiet.h >= 44 && quiet.w >= 44 && thrown && felt1 === felt0 && stored === 'off',
    `with Vibration off nothing buzzes, not even a blast ${JSON.stringify({ quiet: quiet.text, thrown, felt0, felt1 })}`);
  assert(/Vibration: on/.test(loud.text) && await buzzes() === felt1 + 1 && await p.evaluate(() => localStorage.getItem('cottontale:haptics') === 'on'), `switched on again, the switch answers with a buzz, and the choice is kept on this device (${loud.text})`);

  // Ambient life: a tree and a fire stir a few frames a second; switched off, an idle table draws nothing.
  await p.evaluate(() => {
    const { board, store } = window.__ct;
    for (const d of board.dice.playing) d.t = 1e9; // put the dice away now, not in the middle of the count
    store.set('b:3,0,3', { i: 'tree' });
    store.set('b:-3,0,3', { i: 'campfire' });
  });
  await p.waitForFunction(() => { const { board } = window.__ct; return !board.dice.playing.length && [...board.props.values()].every((g) => !g.userData.pending); });
  const frames = (ms) => p.evaluate(async (ms) => {
    const { board } = window.__ct, f = board.frames, t = performance.now();
    await new Promise((r) => setTimeout(r, ms));
    return { n: board.frames - f, rate: (board.frames - f) / ((performance.now() - t) / 1000) };
  }, ms);
  const off = await flip('Ambient motion');
  assert(/Ambient motion: off/.test(off.text) && off.h >= 44 && off.w >= 44 && (await st()).drawer === null, `ambient motion has a thumb-sized switch in Table (${off.text})`);
  await p.waitForFunction(async () => { const { board } = window.__ct, f = board.frames; await new Promise((r) => setTimeout(r, 400)); return board.frames === f; });
  const still = await frames(1000);
  assert(still.n === 0, `with ambient motion off an idle table draws no frames (${still.n})`);
  // The software renderer here is slow enough to switch ambience off by itself: pretend it is not.
  await p.evaluate(() => { window.__ct.board.slowed = false; window.__ct.board.stirSlow = -1e9; });
  const on = await flip('Ambient motion');
  await p.waitForTimeout(300);
  const stir = await frames(3000);
  const fire = await p.evaluate(() => { const { board } = window.__ct; return { lit: board.lamps.some((l) => l.visible && l.intensity !== l.userData.base), shadows: board.renderer.shadowMap.enabled && board.renderer.shadowMap.needsUpdate /* (with shadows switched off for speed, nothing ever clears the flag) */, alive: board.alive }; });
  assert(/: on/.test(on.text) && fire.alive && stir.n >= 1 && stir.rate < 20 && fire.lit && !fire.shadows, `with it on, leaves and firelight stir at a throttled rate, shadows left alone (${stir.rate.toFixed(1)} frames/s) ${JSON.stringify([on.text, fire, stir])}`);
  await p.evaluate(() => { window.__ct.board.slowed = true; });
  const tired = await frames(700);
  assert(tired.n <= 1, `a device that has had to lower quality gets no ambient frames (${tired.n})`);
  await flip('Ambient motion');

  // Camera: the turn passing to a mini out of view glides the camera to it; a finger on the table stops that.
  const target = () => p.evaluate(() => window.__ct.board.controls.target.toArray());
  // (Stand them somewhere that is off this screen for certain: a wide screen, zoomed out, sees a long way.)
  const far = await p.evaluate(() => {
    const { board, store } = window.__ct, t = board.controls.target, mini = (x, z) => ({ x, y: 0, z, k: 'knight', c: '#3e63dd', n: '', r: 0, s: 1, ini: 5 });
    const off = [[40, 0], [-40, 0], [0, 40], [0, -40], [80, 0], [-80, 0], [0, 80], [0, -80], [160, 0], [-160, 0]].map(([x, z]) => [Math.round(t.x) + x, Math.round(t.z) + z]).filter(([x, z]) => {
      const q = board.ground.position.clone().set(x + 0.5, 0.5, z + 0.5).project(board.camera);
      return Math.abs(q.x) > 1.2 || Math.abs(q.y) > 1.2 || q.z > 1;
    });
    if (off.length < 2) return null;
    store.set('m:far1', mini(...off[0]));
    store.set('m:far2', mini(...off[1]));
    return off[0];
  });
  assert(!!far, 'there is somewhere off this screen to stand a figure');
  await p.waitForFunction(() => ['far1', 'far2'].every((id) => window.__ct.board.minis.get(id)?.group.visible)); // (a figure is shown from the frame after it arrives: only then can a turn lead the camera to it)
  await p.evaluate(() => window.__ct.store.set('turn', { id: 'far1', round: 1 }));
  const glided = await ok(p, ([x, z]) => { const t = window.__ct.board.controls.target; return Math.hypot(t.x - x - 0.5, t.z - z - 0.5) < 0.05 && !window.__ct.board.glide; }, far);
  assert(glided, `the camera glides to the mini whose turn it is when it is out of view ${JSON.stringify(await p.evaluate(() => { const b = window.__ct.board; return { target: b.controls.target.toArray().map((v) => +v.toFixed(2)), glide: !!b.glide, turn: b.turnId, follow: b.followTurns, shown: b.minis.get('far1')?.group.visible, fingers: b.pointers.size, hand: b.hand.length }; }))} (far1 at ${far})`);
  // A finger already on the table (somewhere clear of the turn strip and the dock): the camera stays put.
  const finger = await bareSpot();
  await touch('touchStart', [finger]);
  const fingers = await p.evaluate(([x, y]) => { const { board } = window.__ct, e = document.elementFromPoint(x, y); return { pointers: board.pointers.size, hand: board.hand.length, under: `${e?.tagName}#${e?.id}`, follow: board.followTurns, sel: board.selected }; }, finger);
  await p.evaluate(() => window.__ct.store.set('turn', { id: 'far2', round: 1 }));
  await p.waitForFunction(() => window.__ct.board.turnId === 'far2');
  await p.waitForTimeout(200);
  const held = await target();
  await touch('touchEnd', []);
  assert(Math.hypot(held[0] - far[0] - 0.5, held[2] - far[1] - 0.5) < 0.05 && (await p.evaluate(() => !window.__ct.board.glide)), `the camera does not move while a finger is on the table ${JSON.stringify({ finger, fingers, held })}`);
  // A glide under way (frames held still so it cannot finish first) is dropped the moment a finger lands.
  await p.evaluate(() => window.__ct.board.renderer.setAnimationLoop(null));
  await p.evaluate(() => window.__ct.store.set('turn', { id: 'far1', round: 2 })); // (in view already: no move)
  await p.waitForFunction(() => window.__ct.board.turnId === 'far1');
  // (Stand the other one somewhere that is off this screen for certain: a wide screen sees a long way.)
  await p.evaluate(() => {
    const { board, store } = window.__ct, v = store.get('m:far2'), t = board.controls.target;
    const off = [[-40, 0], [0, 40], [0, -40], [-80, 0]].map(([x, z]) => [Math.round(t.x) + x, Math.round(t.z) + z]).find(([x, z]) => {
      const q = board.ground.position.clone().set(x + 0.5, 0.5, z + 0.5).project(board.camera);
      return Math.abs(q.x) > 1.2 || Math.abs(q.y) > 1.2 || q.z > 1;
    });
    if (off) store.set('m:far2', { ...v, x: off[0], z: off[1] });
  });
  await p.evaluate(() => window.__ct.store.set('turn', { id: 'far2', round: 2 }));
  await p.waitForFunction(() => !!window.__ct.board.glide);
  await touch('touchStart', [finger]);
  const dropped = await p.evaluate(() => !window.__ct.board.glide);
  await touch('touchEnd', []);
  await p.evaluate(() => { const { board } = window.__ct; board.renderer.setAnimationLoop(() => board.frame()); });
  assert(dropped, 'a touch on the table cancels a camera glide at once');
  // Switched off, turns no longer move the camera.
  const follow = await flip('Follow turns');
  const camBefore = await target();
  await p.evaluate(() => window.__ct.store.set('turn', { id: 'far1', round: 3 }));
  await p.waitForFunction(() => window.__ct.board.turnId === 'far1');
  await p.waitForTimeout(200);
  const camAfter = await target();
  assert(/Follow turns: off/.test(follow.text) && follow.h >= 44 && camBefore[0] === camAfter[0] && camBefore[2] === camAfter[2], 'with "Follow turns" off the camera stays where it is');

  // ---- the GM's boulder trap, by touch alone: tap Boulder, press on the table, flick the way it should roll ----
  await p.evaluate(() => window.__ct.session.setGM(true));
  await p.waitForFunction(() => window.__ct.session.amGM());
  await toMode('play');
  await slot('dice');
  bad = await layout();
  await p.tap('.drawer button:text-is("Boulder")');
  await settle();
  assert(await p.evaluate(() => window.__ct.board.boulderArmed && window.__ct.ui.drawer.id === null) && !bad.length, `the GM picks up a boulder from the Dice drawer, which gets out of the way ${bad.join('; ')}`);
  const [bx, by] = await bareSpot(); // (press where the table shows: by now a turn strip may lie over the usual spot)
  await touch('touchStart', [[bx, by]]);
  await touch('touchStart', [[bx, by], [bx + 80, by]]);
  await touch('touchEnd', []);
  await settle();
  assert(await p.evaluate(() => { const { board } = window.__ct; return !board.boulder.held && board.boulder.rolling.length === 0 && board.boulderArmed; }), 'a second finger cancels the boulder without rolling it');
  const builtBefore = (await cells()).length;
  await touch('touchStart', [[bx - 30, by]]);
  await p.waitForFunction(() => window.__ct.board.boulder.held);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[bx - 30 + i * 12, by - i * 4]]); await p.waitForTimeout(16); }
  await touch('touchEnd', []);
  await p.waitForFunction(() => { const { board } = window.__ct; return board.boulder.rolling.length === 1 && !board.boulder.held && !board.boulderArmed; });
  await p.waitForTimeout(400);
  await shot('boulder');
  assert(await p.evaluate(() => { const r = window.__ct.board.boulder.rolling[0]; return r.pos[r.n - 1].distanceTo(r.pos[0]) > 1.5; }) && (await cells()).length === builtBefore, `a flick sends the boulder rolling, and edits no terrain ${JSON.stringify(await p.evaluate(() => { const b = window.__ct.board, r = b.boulder.rolling[0]; return r && { n: r.n, from: r.pos[0].toArray().map((v) => +v.toFixed(1)), to: r.pos[r.n - 1].toArray().map((v) => +v.toFixed(1)) }; }))} ${(await cells()).length}`);

  // ---- the rest of what a finger reaches (e2e.mjs checks these with a mouse, on the old chrome; here by touch) ----
  {
    // An emote and a knock-down, from the figure's More.
    await p.evaluate(() => window.__ct.store.set('turn', null));
    await toMode('play');
    await p.evaluate((id) => window.__ct.board.select(id), m2.id);
    await settle();
    await slot('more');
    await p.evaluate(() => document.querySelector('.drawer button[title="attack"]').scrollIntoView({ block: 'center' }));
    await p.tap('.drawer button[title="attack"]');
    const played = await ok(p, () => window.__ct.board.anims.length === 1, null, 5000) && await ok(p, () => window.__ct.board.anims.length === 0, null, 10000);
    const lying = await p.evaluate((id) => window.__ct.store.get(`m:${id}`).d === true, m2.id);
    await p.tap(`.drawer button:text-is("${lying ? 'Stand up' : 'Knock down'}")`);
    await p.waitForFunction(([id, was]) => (window.__ct.store.get(`m:${id}`).d === true) !== was, [m2.id, lying]);
    await p.tap(`.drawer button:text-is("${lying ? 'Knock down' : 'Stand up'}")`);
    await p.waitForFunction(([id, was]) => (window.__ct.store.get(`m:${id}`).d === true) === was, [m2.id, lying]);
    assert(played && (await st()).drawer === 'more', 'an emote plays and ends, and a figure is knocked down and stood up, from More — which stays up for the next tap');
    await toMode('play');
    // Floors: the stepper in Menu → View hides what is above, on this device only.
    await p.evaluate(() => { const { store } = window.__ct; for (const [x, y] of [[0, 0], [1, 0], [0, 1]]) store.set(`b:${x},${y},5`, { i: 'grass' }); });
    await slot('table');
    bad = await layout();
    await p.tap('.drawer button[title="Hide upper floors"]');
    await settle();
    const cutDown = await p.evaluate(() => ({ level: window.__ct.session.cutState().level, top: window.__ct.board.maxHeight(), says: [...document.querySelectorAll('.drawer button')].map((b) => b.textContent).find((t) => /^Up to \d+$/.test(t)) }));
    for (let i = 0; i < 4 && await p.evaluate(() => window.__ct.session.cutState().level !== Infinity); i++) { await p.tap('.drawer button[title="Show more floors"]'); await settle(); }
    assert(cutDown.top >= 2 && cutDown.level === cutDown.top - 1 && cutDown.says === `Up to ${cutDown.level}` && await p.evaluate(() => window.__ct.session.cutState().level === Infinity && [...document.querySelectorAll('.drawer button')].some((b) => b.textContent === 'All floors')) && !bad.length, `the floors stepper cuts the view down a level and brings it back ${JSON.stringify(cutDown)} ${bad.join('; ')}`);
    await closeDrawer();
    // Copy what is selected (More → Copy), place it from the library (Copied area) with one tap, take it back with one undo.
    await p.evaluate(() => window.__ct.store.set('b:0,1,5', null));
    await toMode('build');
    await p.evaluate(() => window.__ct.board.lookAt(0.5, 0, 6.5));
    await settle(400);
    const blocks0 = (await cells()).length;
    await p.evaluate(() => window.__ct.board.pick(['b:0,0,5', 'b:1,0,5']));
    await settle();
    await inDrawer('more', 'button:has-text("Copy")');
    const lifted = await p.evaluate(() => window.__ct.board.slab?.cells.length);
    await slot('done');
    await pick('Copied area');
    const brush = (await st()).brush;
    await tap(await at(0.5, 0, 8.5));
    const stamped = (await cells()).length;
    await undo();
    assert(lifted === 2 && brush === 'paste' && stamped === blocks0 + 2 && (await cells()).length === blocks0, `Copy keeps what is selected, the library places it with a tap, and one undo removes the whole paste ${JSON.stringify({ lifted, brush, blocks0, stamped })}`);
    await slot('done');
    // Light: a fire, selected, steps how far it shines from More.
    await toMode('build');
    await p.evaluate(() => window.__ct.board.lookAt(-2.5, 0, 3.5));
    await settle(400);
    const lit0 = await get(p, 'b:-3,0,3');
    await tap(await at(-2.5, 0.4, 3.5));
    const chose = await p.evaluate(() => window.__ct.board.picked);
    await inDrawer('more', 'button:has-text("Light")');
    const lit1 = await get(p, 'b:-3,0,3'), litSaid = await p.evaluate(() => document.querySelector('#app .notice').textContent);
    await undo();
    assert(chose.join() === 'b:-3,0,3' && lit1.i === 'campfire' && (lit1.l ?? 1) !== (lit0.l ?? 1) && ((await get(p, 'b:-3,0,3')).l ?? 1) === (lit0.l ?? 1) && /^Light: /.test(litSaid), `a fire, selected, steps its light from More, says what it is now, and undo steps it back ${JSON.stringify({ chose, lit0, lit1, litSaid })}`);
    await closeDrawer();
    await toMode('play');
  }

  // ---- the GM's own pieces: a picture from the phone becomes a figure (Prep → Import), and Packs shows it ----
  {
    // Upright with a file server; lying down with none (the picture stays on the phone and goes from player to player).
    await p.evaluate((list) => window.__ct.store.set('set:blossom', list), tall ? [`http://localhost:${BLOSSOM}`] : []);
    await slot('table');
    await p.tap('.drawer .rowlink:has-text("Import")');
    await p.waitForSelector('#impShoot');
    bad = await layout();
    const inputs = await p.evaluate(() => ({ camera: document.querySelector('#impCamera').getAttribute('capture'), accept: document.querySelector('#impCamera').accept, many: document.querySelector('#impFiles').multiple }));
    assert(inputs.camera === 'environment' && inputs.accept === 'image/*' && inputs.many && !bad.length, `Import offers the camera and the phone's pictures ${bad.join('; ')}`);
    await shot('import');
    await p.setInputFiles('#impFiles', TOKEN);
    await p.waitForSelector('#impCrop');
    await settle();
    bad = await layout();
    // One finger moves the picture, two zoom it; the buttons do the same for a thumb.
    const cropBox = await p.locator('#impCrop').boundingBox(), [kx, ky] = [cropBox.x + cropBox.width / 2, cropBox.y + cropBox.height / 2];
    await p.tap('#impIn');
    await touch('touchStart', [[kx, ky]]);
    for (let i = 1; i <= 4; i++) await touch('touchMove', [[kx + i * 6, ky + i * 3]]);
    await touch('touchEnd', []);
    await touch('touchStart', [[kx - 30, ky]]);
    await touch('touchStart', [[kx - 30, ky], [kx + 30, ky]]);
    for (let i = 1; i <= 4; i++) await touch('touchMove', [[kx - 30 - i * 5, ky], [kx + 30 + i * 5, ky]]);
    await touch('touchEnd', []);
    await settle();
    await shot('import-crop');
    await p.tap('[data-frame="square"]'); // back to the whole picture in a square frame
    await p.tap('#impNext');
    await p.waitForSelector('.impCut');
    await settle();
    const cutBox = await p.locator('.impCut').boundingBox();
    const before = await cutAlpha(p);
    await p.touchscreen.tap(cutBox.x + 5, cutBox.y + 5);
    await settle();
    const erased = await cutAlpha(p);
    // A second finger never edits: rubbing out with two fingers down changes nothing.
    await p.tap('[data-tool="erase"]');
    const [mx, my] = [cutBox.x + cutBox.width / 2, cutBox.y + cutBox.height / 2];
    await touch('touchStart', [[mx, my]]);
    await touch('touchStart', [[mx, my], [mx + 50, my]]);
    for (let i = 1; i <= 4; i++) await touch('touchMove', [[mx + i * 4, my], [mx + 50 + i * 4, my]]);
    await touch('touchEnd', []);
    await settle();
    const twoFingers = await cutAlpha(p);
    bad.push(...await layout());
    assert(before.corner === 255 && erased.corner === 0 && erased.mid === 255 && twoFingers.mid === 255 && !bad.length, `tapping the background cuts it away and leaves the figure; two fingers edit nothing ${JSON.stringify({ before, erased, twoFingers })} ${bad.join('; ')}`);
    await shot('import-cut');
    await p.tap('#impNext');
    await p.waitForSelector('#impName');
    await p.fill('#impName', 'Orc');
    await p.evaluate(() => document.activeElement?.blur());
    bad = await layout();
    await p.waitForTimeout(250);
    await shot('import-name');
    await p.tap('#impDone');
    await p.waitForSelector('.impDone li.ok');
    bad.push(...await layout());
    const saved = await p.evaluate(() => ({ text: document.querySelector('.impDone li.ok').textContent, pack: window.__ct.packs.listPacks()[0] }));
    const piece = saved.pack?.pieces[0];
    assert((tall ? /Stored on 1 server/ : /Saved on this phone and shared with players directly/).test(saved.text) && piece?.group === 'minis' && piece.entry.kind === 'standee' && piece.entry.name === 'Orc'
      && /^image\/(webp|png)$/.test(piece.entry.ref.m) && piece.bytes <= 60 * 1024 + 28 && !bad.length, `a picture becomes a figure of the table's own pack, and says where it was stored (${saved.text.slice(3, 70)}; ${piece?.bytes} bytes) ${bad.join('; ')}`);
    await shot('import-done');
    await p.tap('#impPacks');
    await p.waitForSelector('.pkPiece i[style]');
    bad = await layout();
    await shot('packs');
    await p.tap('.pkPiece');
    await p.tap('.pkDropPiece');
    await p.waitForSelector('.pkYes');
    bad.push(...await layout());
    await p.waitForTimeout(250);
    await shot('packs-confirm');
    await p.tap('.pkKeep');
    await p.tap('.pkRename');
    await p.fill('.pkName', 'Horde');
    await p.evaluate(() => document.activeElement?.blur());
    bad.push(...await layout());
    await p.tap('.pkSave');
    await p.waitForFunction(() => window.__ct.packs.listPacks()[0]?.name === 'Horde' && document.querySelector('.pkHead b')?.textContent === 'Horde');
    assert(await p.evaluate(() => window.__ct.packs.listPacks()[0].pieces.length === 1 && document.querySelectorAll('.pkPiece').length === 1) && !bad.length, `Packs shows the pack with its pieces; removing asks first, in the page; a pack can be renamed ${bad.join('; ')}`);
    await p.evaluate(() => window.__ct.ui.prep.close());
    await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
    // From an import to the table in one tap: "Place it" closes Prep with the new piece in hand.
    await slot('table');
    await p.tap('.drawer .rowlink:has-text("Import")');
    await p.waitForSelector('.impPlace');
    bad = await layout();
    await p.tap('.impPlace');
    await settle(300);
    const inHand = await p.evaluate(() => ({ prep: window.__ct.ui.prep.isOpen, tool: window.__ct.board.tool, mode: window.__ct.session.mode(), hand: document.querySelector('#app .dock [data-slot="hand"] span')?.textContent, k: window.__ct.board.hooks.newMini().k, id: window.__ct.packs.listPacks()[0].pieces[0].id }));
    assert(!inHand.prep && inHand.tool === 'mini' && inHand.mode === 'build' && inHand.hand === 'Orc' && inHand.k === inHand.id && !bad.length, `"Place it" after an import closes Prep with the piece in hand, and the dock says so ${JSON.stringify(inHand)} ${bad.join('; ')}`);
    // And in the library the piece is on the shelf of its pack, with its picture, like any other.
    await slot('hand');
    await p.waitForFunction(() => /url\(/.test(document.querySelector('.drawer .tile[title="Orc"] i')?.getAttribute('style') ?? ''));
    bad = await layout();
    await shot('packs-shelf');
    const shelf = await p.evaluate(() => { const t = document.querySelector('.drawer .tiles h3 ~ .tile[title="Orc"]'); let e = t; while (e && e.tagName !== 'H3') e = e.previousElementSibling; return { name: e?.textContent, figures: [...document.querySelectorAll('.drawer .tiles h3')].map((x) => x.textContent) }; });
    assert(shelf.figures.includes('Horde') && !bad.length, `the new figure is on its pack's shelf in the library, with its picture ${JSON.stringify(shelf)} ${bad.join('; ')}`);
    await closeDrawer();
    await tap(await bareSpot());
    assert(await p.evaluate((id) => [...window.__ct.store.keys('m:')].some((k) => window.__ct.store.get(k).k === id), inHand.id), 'and a tap puts it on the table');
    await undo();
    await toMode('play');
  }
  // ---- the GM's own 3D models: a .glb from the phone, worked through here, previewed, sized by touch and saved (ui/modelPage.ts) ----
  {
    await slot('table');
    await p.tap('.drawer .rowlink:has-text("Import")');
    await p.waitForSelector('#impModel');
    bad = await layout();
    await shot('model-start');
    await p.setInputFiles('#impModelFile', STATUE);
    await p.waitForSelector('#mdSteps, #mdView'); // (the steps, unless it was already through them)
    bad.push(...await layout());
    await shot('model-working');
    await p.waitForSelector('#mdView');
    await p.tap('[data-as="thing"]');
    await p.tap('#mdUp');
    await p.tap('#mdMore');
    await p.waitForTimeout(400);
    bad.push(...await layout());
    await shot('model-preview');
    await p.evaluate(() => document.querySelector('#mdSave').scrollIntoView());
    await shot('model-preview2');
    const shown = await p.evaluate(() => ({ up: document.querySelector('#mdUp').getAttribute('aria-pressed'), size: document.querySelector('#mdSize').textContent, drawn: (() => { const c = document.querySelector('#mdView'); return c.width > 100 && c.height > 100; })() }));
    await p.fill('#mdName', 'Snow thing');
    await p.evaluate(() => document.activeElement?.blur());
    await p.tap('#mdSave');
    await p.waitForFunction(() => [...document.querySelectorAll('.impDone li.ok b')].some((x) => x.textContent === 'Snow thing'));
    bad.push(...await layout());
    await shot('model-done');
    const piece = await p.evaluate(() => window.__ct.packs.listPacks()[0]?.pieces.find((x) => x.entry.kind === 'model'));
    assert(shown.up === 'true' && shown.drawn && piece?.group === 'props' && piece.entry.up === true && piece.entry.tris <= 15000 && !bad.length, `a 3D model from the phone: named steps, a turning preview, stood up and sized by touch, saved as a thing (${shown.size}; ${piece?.bytes} bytes) ${bad.join('; ')}`);
    await p.evaluate(() => window.__ct.ui.prep.close());
    await p.waitForFunction(() => document.querySelector('#prepPages').hidden);
  }

  // ---- the on-screen keyboard: what sits on the bottom edge stays above it (`--kb`, set from the visual viewport) ----
  {
    await toMode('play');
    await slot('dice');
    const box = () => p.evaluate(() => { const r = document.querySelector('#app .drawer').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
    const down = await box();
    await p.evaluate(() => document.documentElement.style.setProperty('--kb', '120px'));
    const up = await box();
    await p.evaluate(() => document.documentElement.style.setProperty('--kb', '0px'));
    assert(Math.round(down.bottom - up.bottom) === 120 && up.top >= 0, `with a keyboard up, the drawer rests on top of it and stays on screen ${JSON.stringify({ down, up })}`);
    await closeDrawer();
  }

  // A theme saved on this device is still under "Mine" when the app is opened again.
  await p.reload();
  await p.click('#join');
  await p.waitForSelector('#app .dock .slot');
  await p.waitForFunction(() => window.__ct.session.full());
  await slot('table');
  await p.tap('.drawer .rowlink:has-text("Theme")');
  await p.waitForSelector('.cards[data-group="mine"] .card');
  const mineKept = await p.evaluate(() => ({ name: document.querySelector('.cards[data-group="mine"] .card b').textContent, shipped: document.querySelectorAll('.cards[data-group="offered"] .card').length }));
  assert(mineKept.name === 'Salt and rum' && mineKept.shipped >= 4, `a saved theme is under Mine after a reload ${JSON.stringify(mineKept)}`);

  await p.context().close();
}

// ---- breaking at a table of two (e2e.mjs 444–466, there by calling the board): the GM breaks by touch, through the dock; ----
// ---- it is one edit, the player sees and hears it burst, cannot do it, and gets none of it under fog ----
{
  console.log('breaking, a GM and a player on phones');
  const a = await join('Ada', 'break-1234', phone('portrait')), A = await hands(a);
  await a.evaluate(() => window.__ct.session.setGM(true));
  await a.waitForFunction(() => window.__ct.session.amGM());
  const b = await join('Bo', 'break-1234', phone('portrait')), B = await hands(b);
  await b.waitForFunction(() => !window.__ct.session.full() && window.__ct.net.peers.size === 1);
  for (const page of [a, b]) await page.evaluate(() => { const { sound } = window.__ct, was = sound.crumble.bind(sound); window.__crumbles = []; sound.crumble = (wood) => { window.__crumbles.push(wood); was(wood); }; });
  const chunks = (page) => page.evaluate(() => window.__ct.board.debris.count);
  /** Look at a piece and tap it, as a finger would. */
  const tapPiece = async (page, H, [x, y, z]) => {
    await page.evaluate(([x, z]) => window.__ct.board.lookAt(x, 0, z), [x, z]);
    await H.settle(400);
    const pt = await H.at(x, y, z);
    if (!await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.id === 'c', pt)) throw new Error(`the chrome covers ${pt.map(Math.round)}`);
    await H.tapAt(pt);
  };
  await a.evaluate(() => { const { store } = window.__ct; store.set('b:9,0,9', { i: 'statue' }); store.set('b:10,0,9', { i: 'table' }); store.set('w:30,0,30,n', { i: 'wall' }); store.set('f:30,30', true); });
  const stood = () => window.__ct.store.get('w:30,0,30,n') && window.__ct.store.get('b:9,0,9') && window.__ct.board.props.get('b:9,0,9')?.userData.pending === undefined && window.__ct.board.props.get('b:10,0,9')?.userData.pending === undefined;
  assert(await ok(b, stood) && await ok(a, stood), 'pieces to break reach the player');
  // A player: a tap on the statue offers nothing, and the board refuses even if asked.
  await tapPiece(b, B, [9.5, 0.6, 9.5]);
  const asPlayer = { slots: await B.slots(), offered: await b.evaluate(() => window.__ct.board.offered) };
  await b.evaluate(() => { window.__ct.board.offer('b:9,0,9'); window.__ct.board.breakOffered(); });
  assert(!asPlayer.slots.includes('break') && asPlayer.offered === null && await b.evaluate(() => window.__ct.store.get('b:9,0,9').i === 'statue' && window.__ct.board.offered === null), `a player cannot break anything: no Break in their dock (${asPlayer.slots})`);
  // The GM: tap the statue, the dock becomes Break / Done and a notice names it; Break does it.
  await tapPiece(a, A, [9.5, 0.6, 9.5]);
  const offered = await a.evaluate(() => { const n = document.querySelector('#app .notice'); return { key: window.__ct.board.offered, says: n.classList.contains('show') ? n.textContent : '' }; });
  assert(offered.key === 'b:9,0,9' && offered.says === 'Statue' && await A.slots() === 'break,done', `the GM's tap on a statue offers to break it, by name ${JSON.stringify(offered)} (${await A.slots()})`);
  await A.slot('break');
  const flew = await chunks(a);
  assert(flew >= 12 && flew <= 24 && await a.evaluate(() => window.__ct.store.get('b:9,0,9').i === 'rock' && window.__ct.board.wobbles.has('b:10,0,9')) && await A.slots() === 'build,dice,ruler,fog,fight,table', `a broken statue leaves a rock, ${flew} chunks fly as one mesh, the table beside it rocks, and the dock goes back`);
  assert(await ok(b, () => window.__ct.store.get('b:9,0,9').i === 'rock' && window.__ct.board.debris.count >= 12 && window.__ct.board.wobbles.size > 0), 'the player sees it burst too (the break is said in a live message: a removal alone bursts nothing)');
  const heard = [await a.evaluate(() => window.__crumbles.length), await b.evaluate(() => window.__crumbles.length)];
  assert(heard[0] === 1 && heard[1] === 1, `and both hear it crumble, once (${heard})`);
  assert(await ok(a, () => window.__ct.board.debris.count === 0 && !window.__ct.board.wobbles.size && !window.__ct.board.wasBusy)
    && await ok(b, () => window.__ct.board.debris.count === 0), 'the debris is gone in a moment and the table is idle again');
  await a.evaluate(() => window.__ct.session.undo());
  assert(await ok(b, () => window.__ct.store.get('b:9,0,9').i === 'statue') && (await chunks(a)) === 0 && (await chunks(b)) === 0, 'undo stands the statue up again, with no debris');
  // Under fog: the GM breaks the wall; the player, who cannot see it, gets no debris.
  await tapPiece(a, A, [30.5, 0.5, 30]);
  assert(await a.evaluate(() => window.__ct.board.offered === 'w:30,0,30,n') && await A.slots() === 'break,done', `a wall under fog is the GM's to tap (${await A.slots()})`);
  await A.slot('break');
  assert(await ok(b, () => !window.__ct.store.get('w:30,0,30,n')) && (await chunks(a)) >= 12, 'a wall under fog breaks for the GM');
  await b.waitForTimeout(400 * SLOW);
  assert((await chunks(b)) === 0 && await b.evaluate(() => !window.__ct.board.breaking.size && window.__crumbles.length === 1), 'and the player sees and hears nothing of it from under the fog');
  await a.context().close();
  await b.context().close();
}

await finish();
