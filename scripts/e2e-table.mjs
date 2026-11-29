// End-to-end check of one table with two seats, in the chrome: Ada and Bo in two desktop
// browsers, synced through a local relay. Presence, building and stacking, dice (picked up,
// thrown, the same result for everyone, in secret), chat, minis and how they feel, and the GM's
// side of the table: who may move what, hit points, hidden minis, turn order, fog, rulers,
// floors, the boulder trap, emotes.
//   npm run build && node scripts/e2e-table.mjs
// (Carried over from the first part of scripts/e2e.mjs, which drove the chrome this one replaced.)
import { SHOTS, SLOW, count, get, hands, start } from './e2e-lib.mjs';

const { join, assert, finish } = await start({ port: 4500 });
const ROOM = 'table-room-1234';

const a = await join('Ada', ROOM);
const b = await join('Bo', ROOM);
const A = await hands(a), B = await hands(b);
// (Frames are slow in a browser without a GPU, and animations run on frames: be patient.)
const ok = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: timeout * SLOW }).then(() => true, () => false);
/** The dock comes to hold exactly these slots (it is redrawn a tick after the table changes). */
const dockIs = (page, want) => ok(page, (want) => [...document.querySelectorAll('#app .dock .slot')].map((s) => s.dataset.slot).join() === want, want, 8000);
const slotsOf = (page) => page.evaluate(() => [...document.querySelectorAll('#app .dock .slot')].map((s) => s.dataset.slot).join());
/** Let go of whatever is selected or in hand, and put the drawer away: the dock is back at rest. */
const rest = async (page) => {
  await page.evaluate(() => window.__ct.ui.drawer.close());
  for (let i = 0; i < 3 && await page.$('#app .dock [data-slot="done"]'); i++) { await page.click('#app .dock [data-slot="done"]'); await page.waitForTimeout(100 * SLOW); }
};
/** Open a drawer from its slot (a player's Chat is the GM's Dice), unless it is open already. */
const open = async (page, id, slot = id) => {
  if (await page.evaluate((id) => window.__ct.ui.drawer.id === id, id)) return;
  await page.click(`#app .dock :is(${slot.split(',').map((s) => `[data-slot="${s}"]`).join()})`);
  await page.waitForSelector(`#app .drawer[data-id="${id}"]:not([hidden])`);
};
const openLog = (page) => open(page, 'dice', 'dice,chat');
/** The dice and chat log, as the Dice drawer shows it. */
const logText = async (page) => { await openLog(page); return page.evaluate(() => document.querySelector('.drawer .msgs').textContent); };
/** Wait for a line of the log; what the first group of `re` caught, or false if it never came. */
const logged = async (page, re, timeout = 30000) => {
  await openLog(page);
  return page.waitForFunction((src) => { const m = new RegExp(src).exec(document.querySelector('.drawer .msgs')?.textContent ?? ''); return m ? m[1] ?? true : null; }, re.source, { timeout: timeout * SLOW }).then((h) => h.jsonValue(), () => false);
};
const say = async (page, text) => { await openLog(page); await page.fill('.drawer input[aria-label="Chat"]', text); await page.press('.drawer input[aria-label="Chat"]', 'Enter'); };
const pickDie = async (page, label) => { await openLog(page); await page.click(`.drawer .dice button:text-is("${label}")`); };
/** Dice: hold them over the table, fling. */
const fling = async (page) => {
  await page.mouse.move(560, 300);
  await page.mouse.down();
  await page.waitForFunction(() => window.__ct.board.dice.held);
  for (let i = 1; i <= 6; i++) { await page.mouse.move(560 + i * 14, 300 + i * 10); await page.waitForTimeout(16); }
  await page.mouse.up();
};
/** Press on a mini and carry it a little way off with the mouse. */
const carry = async (page, H, id) => {
  const [x, y] = await H.miniPt(id);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 70, { steps: 8 });
  await page.mouse.up();
  await H.settle(300);
};

// ---- two seats at one table ----
assert(await ok(a, () => window.__ct.net.peers.size === 1) && await ok(b, () => window.__ct.net.peers.size === 1), 'players see each other');
assert(await a.evaluate(() => !document.querySelector('#tools, #menu, #ring, #top') && window.__ct.session.full()) && await b.evaluate(() => window.__ct.session.full())
  && await dockIs(b, 'build,dice,ruler,fog,fight,table'), 'at a table without a GM both have every power, and the chrome');
await open(b, 'table');
const people = await b.evaluate(() => [...document.querySelectorAll('.drawer .person')].map((p) => p.textContent).sort().join('|'));
assert(people === 'Ada|Bo (you)', `Table lists who is here (${people})`);
await rest(b);
// A press that straddles a sync still clicks: the drawer is not drawn again from under the button.
await b.evaluate(() => window.__ct.session.setWorld('table')); // the sky chips are the bare table's (a panorama brings its own light)
await open(b, 'table');
const night = await b.locator('.drawer button:text-is("Night")').boundingBox();
await b.mouse.move(night.x + night.width / 2, night.y + night.height / 2);
await b.mouse.down();
await b.evaluate(() => window.__ct.session.touch());
await B.settle(200);
await b.mouse.up();
assert(await ok(a, () => window.__ct.store.get('at:sky') === 'night'), 'a button pressed while the table syncs still does its job');
await b.evaluate(() => window.__ct.store.set('at:sky', null));
await rest(b);

// ---- build by clicking the table, then stack a block on top of it ----
await a.evaluate(() => window.__ct.session.arm('grass'));
await a.mouse.click(640, 420);
assert(await ok(a, () => [...window.__ct.store.keys('b:')].length === 1), 'with a block in hand, a click on the table places one');
const [bx, , bz] = await a.evaluate(() => [...window.__ct.store.keys('b:')][0].slice(2).split(',').map(Number));
const top = await A.at(bx + 0.5, 1, bz + 0.5); // the new block's top face
await a.mouse.click(top[0], top[1]);
assert(await ok(b, () => [...window.__ct.store.keys('b:')].length === 2), 'a click on a block puts the next one on top, and the other player gets both');
const ys = await b.evaluate(() => [...window.__ct.store.keys('b:')].map((k) => +k.split(',')[1]).sort());
assert(ys.join() === '0,1', `blocks placed by click and stacked, synced to peer (y=${ys})`);
// Undo and Redo are the pair beside the dock, and what they do reaches everyone.
await a.click('#app .undo [data-u="undo"]');
assert(await ok(b, () => [...window.__ct.store.keys('b:')].length === 1), 'Undo takes the last block off the other player\'s table too');
await a.click('#app .undo [data-u="redo"]');
assert(await ok(b, () => [...window.__ct.store.keys('b:')].length === 2), 'and Redo puts it back');
// At a keyboard, Ctrl+Z and Ctrl+Shift+Z do the same.
await a.keyboard.press('Control+z');
const keyUndo = await ok(b, () => [...window.__ct.store.keys('b:')].length === 1);
await a.keyboard.press('Control+Shift+z');
assert(keyUndo && await ok(b, () => [...window.__ct.store.keys('b:')].length === 2), 'Ctrl+Z undoes and Ctrl+Shift+Z redoes');

// ---- place a mini and drag it ----
await a.evaluate(() => window.__ct.session.armMini('knight'));
await a.mouse.click(500, 500);
assert(await ok(b, () => [...window.__ct.store.keys('m:')].length === 1), 'a mini placed by a click reaches the peer');
const id = await a.evaluate(() => [...window.__ct.store.keys('m:')][0].slice(2));
const before = await get(b, `m:${id}`);
await a.evaluate(() => window.__ct.session.setMode('play'));
await carry(a, A, id);
assert(await ok(b, ([id, x, z]) => { const v = window.__ct.store.get(`m:${id}`); return v.x !== x || v.z !== z; }, [id, before.x, before.z]), 'mini placed, dragged, and the move reached the peer');
await rest(a);

// ---- dice and chat ----
await pickDie(a, 'd20');
assert(await ok(a, () => window.__ct.board.dice.playing.length === 0 && window.__ct.board.hand.length === 1 && /1d20 in hand/.test(document.querySelector('.drawer .dice').previousElementSibling.textContent)
  && document.querySelector('#app .dock [data-slot="dice"]').dataset.n === '1', null, 5000), 'tapping a die puts it in your hand, not on the table');
await fling(a);
assert(await a.evaluate(() => window.__ct.ui.drawer.id === null), 'taking hold of the dice over the table puts the drawer away');
await say(a, 'hello table');
assert(await a.evaluate(() => document.activeElement === document.querySelector('.drawer input[aria-label="Chat"]') && /Ada: hello table/.test(document.querySelector('.drawer .msgs').textContent)), 'what was just said shows in the log at once, with the chat box still ready for the next line');
assert(await ok(b, () => window.__ct.board.dice.playing.length === 1), 'thrown dice appear on the peer\'s table');
const [ra, rb] = await Promise.all([logged(a, /rolled 1d20: (\d+)/), logged(b, /rolled 1d20: (\d+)/)]);
assert(ra && ra === rb && +ra >= 1 && +ra <= 20, `physics roll lands on the same result for both players (${ra}, ${rb})`);
assert(await b.evaluate((r) => document.querySelector('#toast big')?.textContent === r, ra), 'and the result is shown large on the other player\'s table as well');
await pickDie(a, 'd100');
await pickDie(a, 'd100');
await pickDie(a, 'd8');
assert(await a.evaluate(() => window.__ct.session.dice.text()) === '2d100+1d8', 'dice of several kinds gather in one hand');
await fling(a);
assert(await logged(a, /rolled 2d100\+1d8: /), 'a mixed hand with percentile dice is thrown and read');
await say(a, '/r 4d6+2');
assert(await a.evaluate(() => window.__ct.session.dice.text() === '4d6+2' && window.__ct.ui.drawer.id === null), '/r puts real dice in the hand, with the bonus, and clears the table for the throw');
await fling(a);
await say(a, '/r 3d7');
assert(await logged(a, /rolled 4d6\+2/) && await logged(a, /rolled 3d7/), 'dice that do not exist (d7) are rolled as numbers at once');
assert(await logged(b, /rolled 4d6\+2/) && await logged(b, /rolled 2d100\+1d8/) && await logged(b, /rolled 3d7/) && await logged(b, /Ada: hello table/), 'mixed hands, percentile, /r and chat delivered');
if (SHOTS) await a.screenshot({ path: `${SHOTS}/table-dice-desktop.png` });
await rest(a);
await rest(b);

// Dice bounce off the pieces on the table, and a piece that is hit rocks, settles, and stays where it was.
const knock = await a.evaluate(async () => {
  const { board, store } = window.__ct;
  const [id, m] = [...board.minis][0], v = m.val, before = JSON.stringify(store.get(`m:${id}`));
  const solid = board.solidsNear([v.x + 0.5, v.y, v.z + 0.5], 1).some((s) => s.round && s.p[0] === v.x + 0.5 && s.p[2] === v.z + 0.5);
  const at = m.group.position.clone().set(v.x + 0.9, v.y + 0.4, v.z + 0.5);
  board.dice.onBump(at, at.clone().set(-6, 0, 0));
  await new Promise((r) => setTimeout(r, 150));
  const lean = Math.abs(m.group.children[0].rotation.z) + Math.abs(m.group.children[0].rotation.x);
  for (let i = 0; i < 80 && board.wobbles.has(id); i++) await new Promise((r) => setTimeout(r, 100)); // (frames can be slow here)
  const body = board.minis.get(id).group.children[0];
  return { solid, lean, rocking: board.wobbles.has(id), upright: Math.abs(body.rotation.x) + Math.abs(body.rotation.z) < 1e-6, same: before === JSON.stringify(store.get(`m:${id}`)) };
});
assert(knock.solid && knock.lean > 0.02 && !knock.rocking && knock.upright && knock.same, `a mini is solid to dice; knocked, it rocks and settles without changing the table ${JSON.stringify(knock)}`);

// Feel: a moved mini hops over in an arc and lands squashed; a knocked-down one falls rather than snaps.
// All for show: it ends exactly on the resting pose and writes nothing of its own to the table.
const feel = await a.evaluate(async () => {
  const { board, store } = window.__ct;
  const [id, m] = [...board.minis][0], orig = { ...m.val }, body = () => board.minis.get(id).group.children[0];
  // Watch the mini every frame until `until` says it is over (or time runs out).
  const watch = (until, ms = 20000) => new Promise((res) => {
    const seen = { top: -Infinity, squashed: 1, part: false }, t0 = performance.now();
    const tick = () => {
      const g = board.minis.get(id).group, rx = body().rotation.x;
      seen.top = Math.max(seen.top, g.position.y);
      seen.squashed = Math.min(seen.squashed, body().scale.y / (orig.s || 1));
      if (rx < -0.05 && rx > -Math.PI / 2 + 0.05) seen.part = true;
      if (until() || performance.now() - t0 > ms) res(seen); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const calm = () => { const x = board.minis.get(id); return !x.hop && !x.fall && x.squash === undefined && !board.wobbles.has(id); };
  store.set(`m:${id}`, { ...orig, x: orig.x + 2 });
  const hopping = !!board.minis.get(id).hop;
  const hop = await watch(calm);
  const g = board.minis.get(id).group, b = body();
  const landed = g.position.x === orig.x + 2.5 && g.position.y === orig.y && b.scale.y === (orig.s || 1) && b.scale.x === (orig.s || 1) && Math.abs(b.rotation.x) + Math.abs(b.rotation.z) < 1e-6;
  store.set(`m:${id}`, { ...orig, x: orig.x + 2, d: true });
  const fall = await watch(calm);
  const flat = body().rotation.x === -Math.PI / 2;
  store.set(`m:${id}`, { ...orig, x: orig.x + 2 });
  const rise = await watch(calm);
  const up = body().rotation.x === 0;
  store.set(`m:${id}`, orig);
  await watch(calm);
  return { hopping, top: hop.top - orig.y, squashed: hop.squashed, landed, fell: fall.part, flat, rose: rise.part, up, back: JSON.stringify(store.get(`m:${id}`)) === JSON.stringify(orig), calm: calm() };
});
assert(feel.hopping && feel.top > 0.15 && feel.squashed < 0.99 && feel.landed, `a moved mini hops in an arc, lands with a squash and settles exactly on its cell (${JSON.stringify(feel)})`);
assert(feel.fell && feel.flat && feel.rose && feel.up && feel.back && feel.calm, 'a knocked-down mini topples into the lying pose and stands back up, and the table goes quiet again');

// ---- GM tools: one player runs the table, the other only sees and moves what they should ----
await open(a, 'table');
await a.click('.drawer button:has-text("Become the GM")');
assert(await ok(b, (id) => document.body.classList.contains('player') && !window.__ct.session.full() && !window.__ct.session.build() && !window.__ct.board.hooks.canMove(id), id)
  && await ok(b, () => [...document.querySelectorAll('#app .dock .slot')].map((s) => s.dataset.slot).join() === 'dice,ruler,chat,table'), 'with a GM, players lose the build tools and cannot move the GM\'s minis');
assert(await b.evaluate(() => { window.__ct.session.setMode('build'); window.__ct.session.arm('grass'); return window.__ct.board.tool; }) === 'move', 'Build and its brushes are not a player\'s to take up');
await open(b, 'table');
assert(await ok(b, () => [...document.querySelectorAll('.drawer .person')].some((p) => p.textContent === 'Ada · GM')), 'everyone can see who the GM is');
await rest(b);
await rest(a);
{ // A player's hand on the GM's mini moves the camera, never the mini.
  const was = await get(a, `m:${id}`);
  await carry(b, B, id);
  await b.waitForTimeout(500 * SLOW);
  const now = await get(a, `m:${id}`), theirs = await get(b, `m:${id}`);
  assert(now.x === was.x && now.z === was.z && theirs.x === was.x && theirs.z === was.z, 'dragging the GM\'s mini as a player leaves it where it stands');
  await rest(b);
}

// The GM selects the mini where it stands; what can be done to it is the dock, and More.
await a.mouse.click(...await A.miniPt(id));
assert(await ok(a, (id) => window.__ct.board.selected === id, id) && await dockIs(a, 'hp,hide,more,done'), `a click selects the mini, and the GM's dock is what can be done to it (${await slotsOf(a)})`);
await open(a, 'more');
await a.selectOption('.drawer select[aria-label="Who may move it"]', { label: 'Moved by: Bo' });
assert(await ok(b, (id) => window.__ct.board.hooks.canMove(id), id), 'GM hands a mini to a player, who can then move it');
{
  const was = await get(a, `m:${id}`);
  await carry(b, B, id);
  assert(await ok(a, ([id, x, z]) => { const v = window.__ct.store.get(`m:${id}`); return v.x !== x || v.z !== z; }, [id, was.x, was.z]), 'and the player\'s move reaches the GM');
  assert(await dockIs(b, 'hp,more,done'), `a player's own mini gets a player's dock: no Hide (${await slotsOf(b)})`);
  await rest(b);
}

await a.fill('.drawer input[aria-label="Max HP"]', '20');
await a.press('.drawer input[aria-label="Max HP"]', 'Tab');
await open(a, 'hp');
await a.click('.drawer .keys button:text-is("1")');
await a.click('.drawer button:has-text("Damage")');
assert(await ok(b, (id) => { const v = window.__ct.store.get(`m:${id}`); return v.mhp === 20 && v.hp === 19; }, id), 'hit points sync');

await A.slot('hide');
assert(await ok(b, (id) => window.__ct.board.minis.get(id).group.visible === false, id)
  && await a.evaluate((id) => window.__ct.board.minis.get(id).group.visible, id), 'a hidden mini disappears for players but not for the GM');
await A.slot('hide');
assert(await ok(b, (id) => window.__ct.board.minis.get(id).group.visible === true, id), 'and comes back when revealed');

// ---- turn order ----
await open(a, 'more');
await a.fill('.drawer input[aria-label="Initiative"]', '15');
await a.press('.drawer input[aria-label="Initiative"]', 'Tab');
await rest(a);
await open(a, 'fight');
await a.click('.drawer button:has-text("Begin")');
assert(await ok(b, () => { const t = document.querySelector('#app .turn'); return !t.hidden && /Round 1/.test(t.textContent) && !t.querySelector('.next').hidden && window.__ct.session.fight().order.length === 1; }),
  'turn order shows for everyone; the player whose turn it is can end it');
await b.click('#app .turn .next');
assert(await ok(a, () => window.__ct.store.get('turn')?.round === 2 && /Round 2/.test(document.querySelector('#app .turn').textContent)), 'and when they do, the round moves on for the GM too');
await a.click('.drawer button:has-text("End fight")');
assert(await ok(b, () => document.querySelector('#app .turn').hidden && window.__ct.session.fight().order.length === 0), 'ending the fight clears the turn order');
await rest(a);

// ---- fog ----
// How many blocks a player's table shows: everything not under fog or above the cutaway.
const SHOWN = () => {
  const b = window.__ct.board;
  let n = 0;
  for (const l of b.layers.values()) for (const k of l.cells) if (!b.cellHidden(...k.slice(2).split(',').map(Number))) n++;
  return n;
};
const drawn = (page) => page.evaluate(SHOWN);
const shows = (page, n) => page.waitForFunction(`(${SHOWN})() === ${n}`, null, { timeout: 8000 * SLOW }).then(() => true, () => false);
assert((await drawn(a)) === 2 && await shows(b, 2), 'before any fog, both tables show both blocks');
await a.click('#app .dock [data-slot="fog"]');
assert(await dockIs(a, 'fogHide,fogShow,revealAll,asPlayers,done') && !(await b.$('#app .dock [data-slot="fog"]')), `the fog is the GM's tool, with a dock of its own (${await slotsOf(a)})`);
{
  const [x, y] = await A.at(bx + 0.5, 1, bz + 0.5);
  await a.mouse.move(x - 40, y);
  await a.mouse.down();
  await a.mouse.move(x + 40, y, { steps: 8 });
  await a.mouse.up();
}
assert(await ok(b, () => [...window.__ct.store.keys('f:')].length > 0) && await shows(b, 0)
  && (await drawn(a)) === 2, 'fog painted by the GM hides the terrain under it from players only');
await A.slot('revealAll');
assert(await shows(b, 2) && (await count(b, 'f:')) === 0, 'revealing brings it back');
await rest(a);

// ---- the ruler ----
await a.click('#app .dock [data-slot="ruler"]');
await a.mouse.move(300, 520);
await a.mouse.down();
await a.mouse.move(460, 600, { steps: 6 });
await a.mouse.up();
assert(await ok(b, () => window.__ct.board.rulers.size === 1), 'a ruler is visible to the other player while it is out');
await a.mouse.click(300, 520);
assert(await ok(b, () => window.__ct.board.rulers.size === 0), 'a tap puts the ruler away for everyone');
await rest(a);
// A player has the ruler too, straight from the dock.
await B.slot('ruler');
await b.mouse.move(300, 520);
await b.mouse.down();
await b.mouse.move(460, 600, { steps: 6 });
await b.mouse.up();
assert(await ok(a, () => window.__ct.board.rulers.size === 1), 'a player\'s ruler shows on the GM\'s table');
await rest(b);
assert(await ok(a, () => window.__ct.board.rulers.size === 0), 'and goes when the player puts the tool away');

// ---- floors ----
await open(a, 'table');
await a.click('.drawer button[title="Hide upper floors"]');
assert(await shows(a, 1) && (await drawn(b)) === 2, 'cutaway hides the upper floor, for that player only');
await a.click('.drawer button[title="Show more floors"]');
assert(await shows(a, 2), 'and shows it again');
await rest(a);

// ---- a secret roll ----
await openLog(a);
await a.click('.drawer button:has-text("Secret")');
assert(await a.evaluate(() => window.__ct.session.dice.secret) && !(await b.evaluate(() => { window.__ct.session.dice.secret = true; return window.__ct.session.dice.secret; })), 'rolling in secret is the GM\'s to switch on, never a player\'s');
await pickDie(a, 'd6');
await fling(a);
assert(await logged(b, /Ada rolled in secret/) && await ok(b, () => window.__ct.board.dice.playing.some((p) => p.blank))
  && await logged(a, /rolled 1d6: (\d)/), 'a secret GM roll shows players blank dice and no result');
assert(!/rolled 1d6/.test(await logText(b)), 'and the number never reaches the player\'s log');
await openLog(a);
await a.click('.drawer button:has-text("Secret")');
await rest(a);
await rest(b);

// The boulder trap: rolled on the GM's device, replayed for the player, who never sees it under fog.
// The figures in its way go down and are shoved on (the hidden one too, still unseen); one undo puts them back.
await openLog(a);
await a.click('.drawer button:has-text("Boulder")');
assert(await a.evaluate(() => window.__ct.board.boulderArmed && window.__ct.ui.drawer.id === null) && !(await b.evaluate(() => { window.__ct.session.armBoulder(true); return window.__ct.board.boulderArmed; })), 'the boulder is the GM\'s to arm from the Dice drawer, and never a player\'s');
await a.evaluate(() => window.__ct.session.armBoulder(false));
await b.evaluate(() => {
  const { board } = window.__ct, seen = (window.__seen = { fog: 0, clear: 0, leak: 0, rocked: false });
  const watch = () => {
    for (const r of board.boulder.rolling) {
      const fog = Math.floor(r.mesh.position.x) === 26;
      if (fog && r.mesh.visible) seen.leak++;
      else if (fog) seen.fog++;
      else if (r.mesh.visible) seen.clear++;
    }
    if (board.wobbles.has('near')) seen.rocked = true;
    requestAnimationFrame(watch);
  };
  watch();
});
await a.evaluate(() => {
  const { store, board } = window.__ct, fig = (x, z, more) => ({ x, y: 0, z, k: 'knight', c: '#ffffff', n: '', r: 0, s: 1, ...more });
  store.set('m:pin', fig(24, 20));
  store.set('m:near', fig(23, 21)); // beside the path: rocks, but stays standing
  store.set('m:sly', fig(28, 20, { h: true }));
  store.set('f:26,20', true);
  board.hooks.onBoulder([20.5, 1.5, 20.5], [9, 0, 0]);
});
assert(await ok(b, () => window.__ct.board.boulder.rolling.length === 1), 'the GM\'s boulder rolls on the player\'s table too');
const down = (page) => ok(page, () => { const s = window.__ct.store, p = s.get('m:pin'), y = s.get('m:sly'), n = s.get('m:near'); return p.d && p.x === 25 && y.d && y.x === 29 && !n.d && n.x === 23; });
assert(await down(a) && await down(b), 'figures in the boulder\'s way are knocked down and pushed a cell on; one beside it is not');
const gone = (page) => page.waitForFunction(() => window.__ct.board.boulder.rolling.length === 0, null, { timeout: 120000 * SLOW }).then(() => true, () => false);
assert(await gone(b) && await gone(a), 'the boulder goes once it has stopped');
const seen = await b.evaluate(() => ({ ...window.__seen, sly: window.__ct.board.minis.get('sly').group.visible }));
assert(seen.clear > 0 && seen.fog > 0 && !seen.leak && !seen.sly && seen.rocked, `the player sees it roll, but not under fog, and the hidden figure stays hidden ${JSON.stringify(seen)}`);
await a.evaluate(() => { const u = document.querySelector('#app .undo [data-u="undo"]'); if (u.offsetParent && !u.disabled) u.click(); else window.__ct.session.undo(); }); // (in Play the pair only stays a few seconds, and the boulder rolls for longer)
assert(await ok(b, () => { const s = window.__ct.store, p = s.get('m:pin'), y = s.get('m:sly'); return !p.d && p.x === 24 && !y.d && y.x === 28; }), 'one undo stands them all back up');
await a.evaluate(() => { for (const k of ['m:pin', 'm:near', 'm:sly', 'f:26,20']) window.__ct.store.set(k, null); });
assert(await ok(b, () => !window.__ct.store.get('m:pin') && !window.__ct.store.get('f:26,20')), 'trap cleared away');

// ---- emotes and stats on a mini ----
await a.mouse.click(...await A.miniPt(id));
await a.waitForFunction((id) => window.__ct.board.selected === id, id);
await open(a, 'more');
await b.waitForFunction(() => window.__ct.board.anims.length === 0);
await a.click('.drawer button[title="attack"]');
assert(await ok(b, () => window.__ct.board.anims.length === 1) && await ok(b, () => window.__ct.board.anims.length === 0), 'an emote plays on the other player\'s table and ends');
await a.fill('.drawer input[aria-label="Stat 1"]', 'AC 15');
await a.press('.drawer input[aria-label="Stat 1"]', 'Tab');
await a.click('.drawer button:has-text("Knock down")');
assert(await ok(b, (id) => { const v = window.__ct.store.get(`m:${id}`); return v.d === true && v.st?.[0] === 'AC 15'; }, id), 'knocked-down state and extra stats sync');
// Whoever may move the mini may write its stats; anyone else reads them.
await b.mouse.click(...await B.miniPt(id));
await b.waitForFunction((id) => window.__ct.board.selected === id, id);
await open(b, 'more');
assert(await b.evaluate(() => { const i = document.querySelector('.drawer input[aria-label="Stat 1"]'); return i?.value === 'AC 15' && !i.disabled; }), 'the mini\'s owner finds the stats in its details');
await a.click('.drawer button:has-text("Stand up")');
assert(await ok(b, (id) => !window.__ct.store.get(`m:${id}`).d, id), 'and it stands up again');
await a.selectOption('.drawer select[aria-label="Who may move it"]', { label: 'Moved by: GM only' });
assert(await ok(b, () => { const i = document.querySelector('.drawer input[aria-label="Stat 1"]'); return [...document.querySelectorAll('#app .dock .slot')].map((s) => s.dataset.slot).join() === 'details,done' && i?.value === 'AC 15' && i.disabled; }),
  'taken back by the GM, it is the player\'s to look at only: the stats show, and cannot be changed');
await rest(a);
await rest(b);

// ---- a whisper is for one player ----
const c = await join('Cy', ROOM);
assert(await ok(a, () => window.__ct.net.peers.size === 2) && await ok(c, () => window.__ct.net.peers.size === 2), 'a third player sits down');
await say(a, '/w Bo psst');
await say(a, 'for everyone');
assert(await logged(b, /Ada whispers: psst/) && await logged(a, /Ada to Bo: psst/), 'a whisper reaches the player it is for, and says so');
assert(await logged(c, /Ada: for everyone/) && !/psst/.test(await logText(c)), 'and nobody else reads it');
await say(a, '/w Zed hello');
assert(await ok(a, () => /Nobody here is called/.test(document.querySelector('#app .notice')?.textContent ?? '')), 'a whisper to nobody says so instead of going to the table');

await finish();
