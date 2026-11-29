// End-to-end check of the engine under the chrome: two seats at one table, synced through a
// local relay. The GM (Ada) holds a phone upright and uses her fingers; the player (Bo) sits at
// a desktop with a mouse. Carried over from the middle of scripts/e2e.mjs (which drove the old
// chrome): game systems and their character sheets, the scripts a system brings, breaking,
// shots and falls, boards, copy and paste, atmosphere and themes, the theme editor, scene
// presets, pieces from packs, late joiners, and loose pieces poured on the table.
//   npm run build && node scripts/e2e-rules.mjs
// E2E_ONLY=systems,scripts runs only those sections (each leaves the table as it found it).
import { SLOW, count, get, hands, phone, start } from './e2e-lib.mjs';

const { join, assert, finish } = await start({ port: 4510 });
const ONLY = process.env.E2E_ONLY?.split(',');
const section = async (name, run) => { if (ONLY && !ONLY.includes(name)) return; console.log(name); await run(); };
// (Frames are slow in a browser without a GPU, and animations run on frames: be patient.)
const ok = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: timeout * SLOW }).then(() => true, () => false);

// ---- what both seats can be asked ----

/** The dice and chat log, as text: what the Dice drawer lists. */
const lines = (page) => page.evaluate(() => window.__ct.ui.log.lines.map((l) => { const d = document.createElement('div'); d.innerHTML = l; return d.textContent; }));
const said = async (page, re) => (await lines(page)).filter((l) => re.test(l)).length;
const hears = (page, re, timeout) => ok(page, (src) => window.__ct.ui.log.lines.some((l) => new RegExp(src).test(l.replace(/<[^>]+>/g, ''))), re.source, timeout);
const lastSaid = async (page) => (await lines(page)).at(-1);
/** Every notice the seat is shown from now on (they fade, and one takes the place of the last). */
const watchNotices = (page) => page.evaluate(() => {
  if (window.__notes) return;
  const el = document.querySelector('#app .notice'), seen = (window.__notes = []);
  // (Two notices in one breath leave only the second on screen: every text the line was given is kept here.)
  new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) if (n.textContent) seen.push(n.textContent); }).observe(el, { childList: true });
});
const noted = (page, re) => page.evaluate((src) => window.__notes.filter((t) => new RegExp(src).test(t)).length, re.source);
const sys = (page) => page.evaluate(() => window.__ct.session.system()?.id ?? null);
/** Back at rest: no page, no drawer, no sheet, nothing selected, nothing in hand, in Play. (Set-up between checks, not a check.) */
const rest = (page) => page.evaluate(() => {
  const { session, ui } = window.__ct;
  ui.prep.close();
  ui.drawer.close();
  document.querySelector('#sheet:not(.closed) [data-close]')?.click();
  session.dice.empty();
  session.deselect();
  session.setMode('play');
  session.setTool('move');
});
/** A Prep page, the way a GM reaches it: Table, then its row under Prepare. */
const openPage = async (page, h, title) => {
  await h.slot('table');
  await page.click(`#app .drawer .rowlink:has(b:text-is("${title}"))`);
  await page.waitForFunction(() => !document.querySelector('#prepPages').hidden && !!document.querySelector('#prepBody').dataset.page);
};
/** Back to the table with the Back button: from a page to the list, from the list to the table. */
const leavePrep = async (page) => {
  for (let i = 0; i < 5 && await page.evaluate(() => !document.querySelector('#prepPages').hidden); i++) { await page.click('#prepPageBack'); await page.waitForTimeout(250 * SLOW); }
  await page.waitForFunction(() => document.querySelector('#prepPages').hidden && !!document.querySelector('#app .dock .slot')?.offsetParent);
};
const pickRules = (page, name) => page.click(`#prepBody button:has(b:text-is("${name}"))`);
/**
 * A button pressed while the chrome is told the table changed (as a peer's hello does every few seconds), and let go
 * only after: the redraw must not take the button from under the press, or no click follows and the tap is lost.
 * (With the mouse: a finger's click goes to whatever is under it when it lifts, a mouse's only to what it pressed.)
 */
const pressAcross = async (page, h, selector) => {
  const el = page.locator(selector);
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.__ct.session.touch());
  await page.waitForTimeout(150 * SLOW);
  await page.mouse.up();
  await h.settle();
};
/** Put a condition on the figure (or take it off) from the open sheet. */
const setCond = async (page, cond, on = true) => {
  await page.click(`#sheet [data-cond="${cond}"]`);
  return ok(page, ([id, c, on]) => !!window.__ct.store.get(`m:${id}`).cn?.includes(c) === on, [HERO, cond, on]);
};
const closeDrawer = (page) => page.evaluate(() => window.__ct.ui.drawer.close());
const drawerButton = (page, text) => page.click(`#app .drawer button:text-is("${text}")`);
/** The next turn, as the GM takes it: Begin in the Fight drawer before a fight, the turn strip's Next during one. */
const nextTurn = async (page, h) => {
  if (await page.evaluate(() => !!window.__ct.session.fight().current)) { await closeDrawer(page); await page.click('#app .turn .next'); return; }
  await h.slot('fight');
  await drawerButton(page, 'Begin');
  await closeDrawer(page);
};
const endFight = async (page, h) => { await closeDrawer(page); await h.slot('fight'); await drawerButton(page, 'End fight'); await closeDrawer(page); };
const undo = (page) => page.click('#app .undo [data-u="undo"]');
/** Dice: press on the table, hold them over it, fling (the player's mouse). */
const fling = async (page) => {
  await page.mouse.move(560, 300);
  await page.mouse.down();
  await page.waitForFunction(() => window.__ct.board.dice.held);
  for (let i = 1; i <= 6; i++) { await page.mouse.move(560 + i * 14, 300 + i * 10); await page.waitForTimeout(16); }
  await page.mouse.up();
};
// How many blocks a player's table shows: everything not under fog or above the cutaway.
const SHOWN = () => {
  const b = window.__ct.board;
  let n = 0;
  for (const l of b.layers.values()) for (const k of l.cells) if (!b.cellHidden(...k.slice(2).split(',').map(Number))) n++;
  return n;
};
const shows = (page, n) => page.waitForFunction(`(${SHOWN})() === ${n}`, null, { timeout: 8000 * SLOW }).then(() => true, () => false);
/** Bring a spot of the table to the middle of what can be seen. */
const lookAt = async (page, x, y, z) => { await page.evaluate(([x, y, z]) => window.__ct.board.lookAt(x, y, z), [x, y, z]); await page.waitForTimeout(300 * SLOW); };

// ---- the table: a GM on a phone, a player at a desktop, a small scene, and a figure that is the player's ----

const ROOM = 'rules-room-1234', HERO = 'hero';
const a = await join('Ada', ROOM, phone('portrait'));
const b = await join('Bo', ROOM);
await a.waitForFunction(() => window.__ct.net.peers.size === 1);
await b.waitForFunction(() => window.__ct.net.peers.size === 1);
assert(true, 'the GM (on a phone) and a player (at a desktop) see each other');
const A = await hands(a), B = await hands(b);
const mini = (page, id = HERO) => get(page, `m:${id}`);
/** Select a figure the way its owner does: a tap on it (a finger for the GM, the mouse for the player). On a busy machine a tap can be read as a press, so it is tried again. */
const tapMini = async (page, h, id = HERO) => {
  for (let i = 0; i < 4; i++) {
    const at = await h.miniPt(id);
    if (page === a) await h.tapAt(at); else { await page.mouse.click(at[0], at[1]); await h.settle(); }
    if (await ok(page, (id) => window.__ct.board.selected === id, id, 2000)) return true;
  }
  return false;
};
const bo = await b.evaluate(() => window.__ct.session.meId);
await a.evaluate(([bo, id]) => {
  const { store } = window.__ct;
  store.set('b:0,0,0', { i: 'stone' });
  store.set('b:0,1,0', { i: 'stone' });
  store.set(`m:${id}`, { x: 2, y: 0, z: 1, k: 'knight', c: '#3e63dd', n: '', r: 0, s: 1, o: bo, hp: 19, mhp: 20 });
}, [bo, HERO]);
await b.waitForFunction((id) => !!window.__ct.store.get(`m:${id}`), HERO);
await a.evaluate(() => window.__ct.session.setGM(true));
assert(await ok(b, (id) => document.body.classList.contains('player') && window.__ct.board.hooks.canMove(id), HERO) && await B.slots() === 'dice,ruler,chat,table',
  `with a GM, the player has the short dock and moves the figure that was handed to them (${await B.slots()})`);
assert(await A.slots() === 'build,dice,ruler,fog,fight,table' && await a.evaluate(() => !window.__ct.ui.drawer.id), 'the GM of a table that is not empty is asked nothing on sitting down');
const dialogs = [];
for (const page of [a, b]) { page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); }); await watchNotices(page); }

// ---- game systems: rules as data, with the GM's app as the referee ----
await section('systems', async () => {
  await rest(a); await rest(b);
  await a.evaluate((id) => { const { store } = window.__ct; const { cn: _c, ini: _i, sv: _s, fx: _f, ...v } = store.get(`m:${id}`); store.set(`m:${id}`, { ...v, n: '', hp: 19, mhp: 20 }); }, HERO);
  assert(await tapMini(a, A) && await A.slots() === 'hp,hide,more,done' && await B.slots() === 'dice,ruler,chat,table'
    && await a.evaluate(() => document.querySelector('#sheet').classList.contains('closed') && !document.body.classList.contains('sys')), `with no system on the table there is no sheet anywhere (GM, figure selected: ${await A.slots()}; player: ${await B.slots()})`);
  await A.slot('done');
  await openPage(a, A, 'Rules');
  await pressAcross(a, A, '#prepBody button:has(b:text-is("Lantern d20"))');
  assert(await ok(a, () => window.__ct.session.system()?.id === 'lantern-d20', null, 5000), 'a press on the Rules page that the page is drawn again under still picks');
  assert(await ok(b, () => window.__ct.session.system()?.id === 'lantern-d20' && document.body.classList.contains('sys')), 'the GM picks a system on the Rules page and it reaches the player');
  assert(await ok(a, () => document.querySelector('#prepBody button.on b')?.textContent === 'Lantern d20') && await hears(a, /Rules: Lantern d20\./) && await hears(b, /Rules: Lantern d20\./),
    'the page marks the system in use, and the log tells both tables which rules are played');
  await leavePrep(a);
  await A.slot('dice');
  const tray = await a.evaluate(() => [...document.querySelectorAll('#app .drawer .dice button')].map((x) => x.textContent).filter(Boolean).join());
  assert(tray === 'd4,d6,d8,d10,d12,d20,d100', `the dice tray offers the dice the game uses (${tray})`);
  await pressAcross(a, A, '#app .drawer .dice button:text-is("d20")');
  assert(await ok(a, () => window.__ct.board.hand.join() === 'd20', null, 5000), 'a press in a drawer that the drawer is drawn again under still acts');
  await a.evaluate(() => window.__ct.session.dice.empty());
  await closeDrawer(a);

  // The player opens the sheet of the piece they were handed, changes a stat, and rolls it.
  assert(await tapMini(b, B) && await ok(b, () => [...document.querySelectorAll('#app .dock .slot')].map((x) => x.dataset.slot).join() === 'hp,conditions,sheet,more,done'), `a system adds Conditions and Sheet to the dock of a selected figure (${await B.slots()})`);
  await B.slot('sheet');
  await b.fill('#sheet [data-stat="str"]', '16');
  await b.press('#sheet [data-stat="str"]', 'Tab');
  assert(await ok(a, (id) => window.__ct.store.get(`m:${id}`).sv?.str === 16, HERO) && await ok(b, () => /d20\+3/.test(document.querySelector('#sheet [data-roll="str"]')?.textContent ?? '')), 'a stat entered on the sheet is stored raw; its modifier is derived');
  await b.click('#sheet [data-roll="str"]');
  assert(await b.evaluate(() => window.__ct.board.hand.join() === 'd20' && document.querySelector('#sheet').classList.contains('closed')), 'tapping a rollable stat puts its dice in the hand, and the sheet gets out of the way of the throw');
  await fling(b);
  const read = (page) => page.waitForFunction(() => /Strength 1d20\+3: (\d+) \[(\d+)\] \+ 3/.exec(window.__ct.ui.log.lines.join('\n').replace(/<[^>]+>/g, ''))?.slice(1, 3).join()).then((h) => h.jsonValue());
  const [sa, sb] = await Promise.all([read(a), read(b)]);
  const [tot, die] = sa.split(',').map(Number);
  assert(sa === sb && tot === die + 3 && die >= 1 && die <= 20, `a sheet roll lands on the same face for both, and the total is the face plus the modifier (${die} + 3 = ${tot})`);
  await A.slot('dice');
  assert(await a.evaluate(() => /Bo as Knight · Strength 1d20\+3: \d+/.test(document.querySelector('#app .drawer .msgs').textContent)), 'the roll is in the GM\'s Dice drawer, with who rolled and as whom');
  await closeDrawer(a);

  // With nothing selected, the dock opens the player's own character.
  await B.slot('done');
  // The player's own character is in the corner, and opens its sheet: the dock has no Sheet slot to spare for it.
  assert(await B.slots() === 'dice,ruler,chat,table' && await b.evaluate(() => { const c = document.querySelector('#app .portrait'); return !c.hidden && /Knight/.test(c.textContent); }), `a player with a character has it in the corner, in place of a Sheet slot (${await B.slots()})`);
  await b.click('#app .portrait');
  assert(await ok(b, () => !document.querySelector('#sheet').classList.contains('closed') && document.querySelector('#sheet [data-stat="str"]')?.value === '16'), 'the portrait opens the sheet of the piece the player was handed');
  // A condition the GM puts on the piece shows for the player: on the piece, and in how they roll.
  assert(await tapMini(a, A) && await A.slots() === 'hp,conditions,hide,sheet,more,done', `the GM's dock for a figure has six slots with rules in play (${await A.slots()})`);
  await A.slot('conditions');
  await pressAcross(a, A, '#sheet [data-cond="poisoned"]');
  const poisoned = await ok(a, (id) => !!window.__ct.store.get(`m:${id}`).cn?.includes('poisoned'), HERO, 5000);
  assert(poisoned, 'a press on the sheet that the sheet is drawn again under still acts');
  const marked = await ok(b, (id) => window.__ct.store.get(`m:${id}`).cn?.includes('poisoned') && window.__ct.board.minis.get(id).sig.includes('🤢')
    && /2d20kl1\+3/.test(document.querySelector('#sheet [data-roll="str"]').textContent) && document.querySelector('#sheet [data-cond="poisoned"]').classList.contains('on'), HERO);
  assert(poisoned && marked, `a condition applied by the GM from the dock marks the piece for the player and changes their rolls${marked ? '' : ` ${JSON.stringify(await b.evaluate((id) => ({ v: window.__ct.store.get(`m:${id}`), sig: window.__ct.board.minis.get(id).sig, closed: document.querySelector('#sheet').classList.contains('closed'), roll: document.querySelector('#sheet [data-roll="str"]')?.textContent, on: document.querySelector('#sheet [data-cond="poisoned"]')?.className, focus: document.activeElement?.outerHTML.slice(0, 120) }), HERO))} GM: ${JSON.stringify(await a.evaluate(() => ({ closed: document.querySelector('#sheet').classList.contains('closed'), on: document.querySelector('#sheet [data-cond="poisoned"]')?.className })))}`}`);
  const fit = await a.evaluate(() => {
    const s = document.querySelector('#sheet').getBoundingClientRect(), d = document.querySelector('#app .dock').getBoundingClientRect();
    const small = [...document.querySelectorAll('#sheet button')].filter((x) => x.offsetParent && (x.getBoundingClientRect().height < 43.5 || x.getBoundingClientRect().width < 43.5)).map((x) => x.title || x.textContent);
    return { in: s.left >= 0 && s.top >= 0 && s.right <= innerWidth + 0.5 && s.bottom <= d.top + 0.5, small, sideways: document.documentElement.scrollWidth > innerWidth };
  });
  assert(fit.in && !fit.small.length && !fit.sideways, `on the phone the sheet sits above the dock, inside the screen, with targets a thumb can hit ${JSON.stringify(fit)}`);
  await A.shot('sheet-phone');

  // A named roll that feeds the turn order, thrown with the dice the condition imposes.
  await b.click('#sheet [data-roll="initiative"]');
  assert(await b.evaluate(() => window.__ct.board.hand.join() === 'd20,d20'), 'poisoned: two dice are thrown, the lower is kept');
  await fling(b);
  assert(await ok(a, (id) => { const m = /Initiative 2d20kl1: (\d+) /.exec(window.__ct.ui.log.lines.join('\n').replace(/<[^>]+>/g, '')); return !!m && window.__ct.store.get(`m:${id}`).ini === +m[1]; }, HERO), 'the initiative roll puts the piece in the turn order with its total');

  // A trigger: burning hurts at the start of the turn. Only the GM's app applies it, once.
  await setCond(a, 'burning');
  await ok(b, (id) => window.__ct.store.get(`m:${id}`).cn?.includes('burning'), HERO);
  const hp0 = (await mini(a)).hp;
  await a.click('#sheet [data-close]');
  await A.slot('done');
  await nextTurn(a, A);
  assert(await hears(b, /Burning: \d/), 'a trigger fires at the start of the turn and its line reaches the player');
  await a.waitForTimeout(700 * SLOW);
  const burn = +/Burning: (\d)/.exec((await lines(a)).join('\n'))[1];
  const [ma, mb] = [await mini(a), await mini(b)];
  assert(burn >= 1 && burn <= 4 && ma.hp === hp0 - burn && mb.hp === ma.hp && (await said(a, /Burning: \d/)) === 1 && (await said(b, /Burning: \d/)) === 1
    && ma.fx?.length === 1, `the trigger fired exactly once, on both tables (${hp0} − ${burn} = ${ma.hp})`);
  assert(await b.evaluate(() => { const t = document.querySelector('#app .turn'); return !t.hidden && /Knight/.test(t.textContent) && !t.querySelector('.next').hidden; }), 'the turn strip shows the player whose turn it is, with Next in reach');
  // Dropping to nothing is a happening of its own: the rules mark the piece and say so.
  await a.evaluate((id) => { const { store } = window.__ct; store.set(`m:${id}`, { ...store.get(`m:${id}`), hp: 0 }); }, HERO);
  assert(await ok(b, (id) => window.__ct.store.get(`m:${id}`).cn?.includes('down'), HERO) && await hears(b, /is down!/), 'hit points running out puts the piece down for everyone');
  await a.evaluate((id) => { const { store } = window.__ct; const { cn: _, ...v } = store.get(`m:${id}`); store.set(`m:${id}`, { ...v, hp: 19 }); }, HERO);
  await endFight(a, A);
  assert(await ok(b, (id) => !window.__ct.store.get('turn') && window.__ct.store.get(`m:${id}`).ini === undefined && document.querySelector('#app .turn').hidden, HERO), 'End fight in the Fight drawer clears the turn order for everyone');
  await openPage(a, A, 'Rules');
  await pickRules(a, 'No rules');
  assert(await ok(b, () => !document.body.classList.contains('sys') && !window.__ct.session.system() && document.querySelector('#sheet').classList.contains('closed'))
    && await B.slots() === 'dice,ruler,chat,table', `clearing the rules puts the table back as it was: the open sheet closes and the Sheet slot goes (${await B.slots()})`);
  await leavePrep(a);
  await a.evaluate((id) => { const { store } = window.__ct; const { sv: _s, fx: _f, ...v } = store.get(`m:${id}`); store.set(`m:${id}`, v); }, HERO);
});

// ---- breaking, shots and falls: one edit each (or none), and the show is worked out on every device ----
await section('world', async () => {
  await rest(a); await rest(b);
  // Breaking: the GM smashes a statue. It is one edit (rubble is left, undo restores it), and the
  // debris and the rocking are worked out on each device; under fog a player gets none of it.
  const smash = (page, key) => page.evaluate((key) => { const { board } = window.__ct; board.offer(key); board.breakOffered(); }, key);
  const chunks = (page) => page.evaluate(() => window.__ct.board.debris.count);
  // (Debris lasts a moment: each seat keeps count of the most it drew, and of what rocked.)
  const watchDebris = (page) => page.evaluate(() => {
    const { board } = window.__ct, w = (window.__debris = { most: 0, rocked: [] });
    clearInterval(window.__debrisTimer);
    window.__debrisTimer = setInterval(() => { w.most = Math.max(w.most, board.debris.count); for (const k of board.wobbles.keys()) if (!w.rocked.includes(k)) w.rocked.push(k); }, 16);
  });
  const debris = (page) => page.evaluate(() => window.__debris);
  await a.evaluate(() => { const { store } = window.__ct; store.set('b:9,0,9', { i: 'statue' }); store.set('b:10,0,9', { i: 'table' }); store.set('w:30,0,30,n', { i: 'wall' }); store.set('f:30,30', true); });
  const stood = () => window.__ct.store.get('w:30,0,30,n') && window.__ct.store.get('b:9,0,9') && window.__ct.board.props.get('b:10,0,9')?.userData.pending === undefined;
  assert(await ok(b, stood) && await ok(a, stood), 'pieces to break reach the player');
  await b.evaluate(() => { window.__ct.board.offer('b:9,0,9'); window.__ct.board.breakOffered(); });
  await lookAt(b, 9.5, 0, 9.5);
  const there = await B.at(9.5, 0.6, 9.5);
  await b.mouse.click(there[0], there[1]);
  await B.settle();
  assert(await b.evaluate(() => window.__ct.store.get('b:9,0,9').i === 'statue' && window.__ct.board.offered === null && !document.querySelector('#app .dock [data-slot="break"]')), 'a player cannot break anything: a tap on the statue offers nothing');
  // The GM taps the statue in Play: the dock offers Break, and a second, deliberate tap does the breaking.
  await lookAt(a, 9.5, 0, 9.5);
  await A.tapAt(await A.at(9.5, 0.6, 9.5));
  const offer = await a.evaluate(() => ({ key: window.__ct.board.offered, slots: [...document.querySelectorAll('#app .dock .slot')].map((x) => x.dataset.slot).join() }));
  assert(offer.key === 'b:9,0,9' && offer.slots === 'break,done', `the GM's tap on a statue in Play offers to break it: the dock becomes Break and Done ${JSON.stringify(offer)}`);
  await A.shot('break-phone');
  await watchDebris(a); await watchDebris(b);
  await a.tap('#app .dock [data-slot="break"]');
  assert(await ok(a, () => window.__ct.store.get('b:9,0,9').i === 'rock' && window.__debris.most >= 12 && window.__debris.rocked.includes('b:10,0,9')) && await a.evaluate(() => !document.querySelector('#app .dock [data-slot="break"]') && window.__ct.board.offered === null),
    'a tap on Break smashes it: the statue leaves a rock, and the table beside it rocks');
  assert(await a.evaluate(() => !document.querySelector('#app .undo').hidden), 'and Undo comes up in Play, for a few seconds');
  const flew = (await debris(a)).most;
  assert(flew >= 12 && flew <= 24, `${flew} chunks fly as one mesh`);
  assert(await ok(b, () => window.__ct.store.get('b:9,0,9').i === 'rock' && window.__debris.most >= 12 && window.__debris.rocked.length > 0), 'the player sees it burst too');
  const idle = [await ok(a, () => window.__ct.board.debris.count === 0 && !window.__ct.board.wobbles.size && !window.__ct.board.wasBusy, undefined, 40000), await ok(b, () => window.__ct.board.debris.count === 0)];
  assert(idle[0] && idle[1], `the debris is gone in a moment and the table is idle again ${idle.every(Boolean) ? '' : JSON.stringify([idle, await a.evaluate(() => { const { board } = window.__ct; return { debris: board.debris.count, wobbles: [...board.wobbles.keys()], busy: board.wasBusy, anims: board.anims.length, shots: board.shots.live, dice: board.dice.playing.length }; })])}`);
  await a.evaluate(() => window.__ct.session.undo()); // (the Undo pair has gone by now: in Play it stays up ten seconds)
  assert(await ok(b, () => window.__ct.store.get('b:9,0,9').i === 'statue') && (await chunks(a)) === 0 && (await chunks(b)) === 0, 'Undo stands the statue up again, with no debris');
  await watchDebris(a); await watchDebris(b);
  await smash(a, 'w:30,0,30,n');
  assert(await ok(b, () => !window.__ct.store.get('w:30,0,30,n')) && await ok(a, () => window.__debris.most >= 12), 'a wall under fog breaks for the GM');
  await b.waitForTimeout(400 * SLOW);
  assert((await debris(b)).most === 0 && await b.evaluate(() => !window.__ct.board.breaking.size), 'and the player sees no debris from under the fog');
  await a.evaluate(() => { const { store } = window.__ct; for (const k of ['b:9,0,9', 'b:10,0,9', 'f:30,30']) store.set(k, null); });
  assert(await ok(b, () => !window.__ct.store.get('b:9,0,9') && !window.__ct.store.get('f:30,30')), 'cleared up after the breaking');

  // Shots: an arrow from one mini to another flies on every table, rocks the target, and changes nothing.
  await a.evaluate((id) => {
    const { store } = window.__ct, v = store.get(`m:${id}`);
    // Stand it a couple of cells off, on whichever side has nothing built in between.
    const open = (dx) => [1, 2].every((i) => !store.get(`b:${v.x + dx * i},${v.y},${v.z}`) && !store.get(`b:${v.x + dx * i},${v.y + 1},${v.z}`));
    store.set('m:target', { ...v, x: v.x + (open(1) ? 2 : -2), n: 'Target', o: undefined });
  }, HERO);
  assert(await ok(b, () => window.__ct.board.minis.get('target')?.group.visible), 'a second mini to shoot at');
  await b.evaluate(() => { const { shots } = window.__ct.board, fire = shots.fire.bind(shots); window.__fired = 0; shots.fire = (...args) => { window.__fired++; fire(...args); }; });
  await tapMini(a, A);
  const shootAt = async (kind) => {
    await A.slot('more');
    await a.click(`#app .drawer button[title="${kind}"]`);
    const armed = await a.evaluate(() => !!window.__ct.board.aimed && !window.__ct.ui.drawer.id);
    const spot = await a.evaluate(() => window.__ct.board.spotOf('target'));
    await A.tapAt([spot.x, spot.y]);
    return armed;
  };
  const tableBefore = await a.evaluate(() => JSON.stringify(window.__ct.store.dump()));
  const armed = await shootAt('Arrow');
  assert(armed && await a.evaluate((id) => window.__ct.board.selected === id && window.__ct.board.aimed === null, HERO), 'More → Arrow puts the drawer away and waits for a target; tapping the target fires, and leaves the shooter selected');
  assert(await ok(b, () => window.__ct.board.shots.live > 0) && await ok(b, () => window.__ct.board.wobbles.has('target'))
    && await ok(b, () => window.__ct.board.shots.live === 0 && window.__ct.board.wobbles.size === 0), 'a shot flies on the other table, rocks the mini it hits, and is gone');
  assert(await a.evaluate((t) => JSON.stringify(window.__ct.store.dump()) === t, tableBefore) && await b.evaluate(() => window.__fired === 1), 'and nothing on the table changed');
  // A hidden mini must not give itself away: players see no shot at it, and it does not flinch.
  await a.evaluate(() => { const { store } = window.__ct; store.set('m:target', { ...store.get('m:target'), h: true }); });
  assert(await ok(b, () => window.__ct.board.minis.get('target').group.visible === false), 'the GM hides the target');
  await shootAt('Fire bolt');
  assert(await ok(a, () => window.__ct.board.wobbles.has('target')) && await ok(a, () => window.__ct.board.shots.live === 0), 'the GM sees the shot at a hidden mini land');
  await b.waitForTimeout(300 * SLOW);
  assert(await b.evaluate(() => window.__fired === 1 && window.__ct.board.shots.live === 0 && window.__ct.board.wobbles.size === 0), 'players see nothing of a shot at a hidden mini');
  await a.evaluate(() => window.__ct.store.set('m:target', null));
  await A.slot('done');

  // Shoved off a tower, a mini falls: it lands knocked down and everyone is told, but never about a hidden one.
  await a.evaluate(() => {
    const { store } = window.__ct, mini = { k: 'knight', c: '#fff', r: 0, s: 1, o: '*', x: 30, y: 3, z: 30 };
    for (let y = 0; y < 3; y++) for (const x of [30, 40]) store.set(`b:${x},${y},30`, { i: 'stone' });
    store.set('m:tower', { ...mini, n: 'Goblin' });
    store.set('m:lurker', { ...mini, n: 'Lurker', x: 40, h: true });
  });
  await b.waitForFunction(() => window.__ct.store.get('m:tower') && window.__ct.store.get('m:lurker')); // (the pieces first: a fall is only announced for a mini the device knows)
  await a.evaluate(() => { const { board } = window.__ct; board.hooks.onShove('lurker', 1, 0); board.hooks.onShove('tower', 1, 0); });
  const fellFor = await ok(b, () => { const v = window.__ct.store.get('m:tower'), l = window.__ct.store.get('m:lurker'); return !!v && !!l && v.x === 31 && v.y === 0 && v.d === true && l.x === 41 && l.y === 0 && window.__notes.some((t) => /Goblin fell 15 ft/.test(t)); });
  assert(fellFor && (await noted(a, /Goblin fell 15 ft/)) === 1 && (await noted(a, /Lurker fell 15 ft/)) === 1 && (await noted(b, /Lurker/)) === 0 && (await said(b, /Lurker/)) === 0,
    `a mini shoved off a tower falls, lands knocked down, and a notice tells everyone; a hidden one falls unannounced ${JSON.stringify(await b.evaluate(() => [window.__ct.store.get('m:tower'), window.__ct.store.get('m:lurker'), window.__notes.slice(-3)]))}`);
  await a.evaluate(() => { const { store } = window.__ct; for (const k of ['m:tower', 'm:lurker']) store.set(k, null); for (let y = 0; y < 3; y++) for (const x of [30, 40]) store.set(`b:${x},${y},30`, null); });
  await b.waitForFunction(() => !window.__ct.store.get('b:40,2,30'));
});

// ---- scripts a system brings: boxed in (QuickJS in a worker), on the referee's device only, and only once allowed ----
await section('scripts', async () => {
  await rest(a); await rest(b);
  const fetched = new Map([[a, []], [b, []]]);
  for (const [page, list] of fetched) page.context().on('request', (r) => { if (/assets\/script|\.wasm/.test(r.url())) list.push(r.url().split('/').pop()); });
  const box = (page) => fetched.get(page).filter((u) => /worker|wasm/.test(u));
  const BLED = /Robot bleeds: 1 Vigour lost|Robot staunches the wound/;
  const name = (await mini(a)).n;
  await a.evaluate((id) => { const { store } = window.__ct; store.set(`m:${id}`, { ...store.get(`m:${id}`), n: 'Robot', hp: 10, mhp: 10, ini: 12, cn: ['bleeding'] }); }, HERO);
  await openPage(a, A, 'Rules');
  await pickRules(a, 'Hard Knocks');
  await a.waitForSelector('#prepBody [data-scripts="later"]');
  assert(await ok(b, () => window.__ct.session.system()?.id === 'hard-knocks') && box(a).length === 0, 'a system that brings scripts asks the GM first, in the Rules page, and has loaded no engine yet');
  const ask = await a.evaluate(() => {
    const bs = [...document.querySelectorAll('#prepBody [data-scripts]')].map((x) => { const r = x.getBoundingClientRect(); return { what: x.dataset.scripts, h: r.height, in: r.left >= 0 && r.right <= innerWidth }; });
    return { bs, text: document.querySelector('#prepBody .scriptask p').textContent };
  });
  assert(ask.bs.map((x) => x.what).join() === 'allow,later' && ask.bs.every((x) => x.h >= 43.5 && x.in) && /boxed in/.test(ask.text), `the question is Allow or Not now, in thumb-sized buttons, and says what scripts may do ${JSON.stringify(ask.bs)}`);
  await B.slot('table');
  await b.waitForTimeout(3000); // (a referee who is not looking at Rules is told within a few seconds: a player never is)
  assert(await b.evaluate(() => !document.querySelector('[data-scripts]') && !document.querySelector('#app .drawer .rowlink')) && (await said(b, /scripts/i)) === 0 && (await said(a, /bring scripts/)) === 0,
    'a player who does not referee is not asked: no Prep for them, no question, no line about scripts; nor is the GM nagged while looking at the question');
  await closeDrawer(b);

  // Not now: the system works, its scripts do not run, and nothing was fetched for them.
  await a.click('#prepBody [data-scripts="later"]');
  await a.waitForSelector('#prepBody [data-scripts="allow"]');
  assert(await a.evaluate(() => !document.querySelector('#prepBody [data-scripts="later"]') && /off on this device/.test(document.querySelector('#prepBody .scriptask p').textContent)), 'after "Not now" the page says the scripts are off, and still offers Allow');
  await leavePrep(a);
  await nextTurn(a, A);
  await ok(b, (id) => window.__ct.store.get('turn')?.id === id, HERO);
  await a.waitForTimeout(1500 * SLOW);
  let [ma, mb] = [await mini(a), await mini(b)];
  assert(ma.hp === 10 && mb.hp === 10 && mb.cn.join() === 'bleeding' && !(await said(a, BLED)) && !(await said(b, BLED)) && box(a).length === 0 && box(b).length === 0
    && await a.evaluate(() => !localStorage.getItem('cottontale:scripts') || localStorage.getItem('cottontale:scripts') === '[]'), `with "Not now" the trigger's script does not run and the engine is never downloaded (${box(a).length} requests for it)`);

  // Allow: from now on the referee's device runs them, in the box.
  await openPage(a, A, 'Rules');
  await a.click('#prepBody [data-scripts="allow"]');
  await a.waitForSelector('#prepBody [data-scripts="off"]');
  await leavePrep(a);
  await nextTurn(a, A);
  assert(await hears(b, BLED), 'once allowed, the script runs on the turn and its line reaches the player');
  const stopped = (await said(b, /staunches/)) === 1;
  const landed = await ok(b, ([id, stopped]) => { const v = window.__ct.store.get(`m:${id}`); return stopped ? v.hp === 10 && !v.cn?.includes('bleeding') : v.hp === 9 && !!v.cn?.includes('bleeding'); }, [HERO, stopped]);
  await a.waitForTimeout(1000 * SLOW);
  [ma, mb] = [await mini(a), await mini(b)];
  assert(landed && (await said(a, BLED)) === 1 && (await said(b, BLED)) === 1 && ma.hp === mb.hp && mb.hp === (stopped ? 10 : 9),
    `the script ran exactly once and the player sees what it did (${stopped ? 'the bleeding stopped' : 'bled to 9'}; ${ma.hp}/${mb.hp} ${mb.cn ?? ''})`);
  assert(box(a).some((u) => /script\.worker/.test(u)) && box(a).some((u) => /\.wasm$/.test(u)) && fetched.get(b).length === 0
    && await a.evaluate(() => JSON.parse(localStorage.getItem('cottontale:scripts')).length === 1) && await b.evaluate(() => !localStorage.getItem('cottontale:scripts')),
    `only the referee fetched the worker and the engine, each when first needed (GM: ${[...new Set(fetched.get(a))].join(', ')}; player: ${fetched.get(b).length})`);

  // Other scripts are another question: the answer was for that exact set. And what a script can see is nothing of ours.
  const swap = async (bleed, tag, told = false) => {
    const before = await said(a, /These rules bring scripts\. Open Rules to allow them\./);
    await a.evaluate(([id, bleed]) => {
      const { store } = window.__ct;
      store.set('set:system', { ...store.get('set:system'), scripts: { bleed } });
      store.set(`m:${id}`, { ...store.get(`m:${id}`), hp: 10, cn: ['bleeding'] });
    }, [HERO, bleed]);
    await ok(b, (bleed) => window.__ct.session.system()?.scripts?.bleed === bleed, bleed);
    // The GM is at the table, not on the Rules page: a line in the log says where the question is.
    if (told) assert(await ok(a, (n) => window.__ct.ui.log.lines.filter((l) => /These rules bring scripts\. Open Rules to allow them\./.test(l)).length === n + 1, before) && (await said(b, /bring scripts/)) === 0,
      'a referee who is not looking at Rules is told, in the log, where to allow the scripts; the player is not');
    await openPage(a, A, 'Rules');
    await a.waitForSelector('#prepBody [data-scripts="later"]');
    assert(true, `changed scripts are asked about again (${tag})`);
    await a.click('#prepBody [data-scripts="allow"]');
    await a.waitForSelector('#prepBody [data-scripts="off"]');
    await leavePrep(a);
    await nextTurn(a, A);
  };
  await swap('while (true) {}', 'an endless loop', true);
  const STOPPED = /Script "bleed"(: it ran too long| did not answer and was stopped)/;
  assert(await hears(a, STOPPED), `a script that will not stop is interrupted, and the GM is told (${await lastSaid(a)})`);
  // What the engine cannot interrupt (one long built-in after another) ends with the worker.
  await swap('var a = new Array(200000).fill("b"); for (;;) a.sort();', 'a hog');
  assert(await hears(a, /Script "bleed" did not answer and was stopped/), `a script the engine cannot interrupt is ended with its worker (${await lastSaid(a)})`);
  await a.waitForTimeout(600 * SLOW);
  [ma, mb] = [await mini(a), await mini(b)];
  assert(ma.hp === 10 && mb.hp === 10 && !(await said(b, /Script "bleed"/)) && await a.evaluate(() => 1 + 1) === 2, 'neither changed anything, only the GM was told, and the table carries on');
  // A new worker takes the next script. What that one can see is nothing of ours.
  await swap('return [{ say: "probe " + [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts, typeof self, typeof postMessage, typeof document, typeof localStorage, typeof indexedDB, typeof Date].join("") }, { script: "bleed" }];', 'a probe');
  const probed = await hears(b, /probe (undefined){10}$/);
  assert(probed && (await said(b, /probe/)) === 1, `in the worker, a script finds no network, no page, no storage and no clock${probed ? '' : ` (GM: ${(await lines(a)).slice(-4).join(' | ')}; player: ${(await lines(b)).slice(-4).join(' | ')})`}`);

  // Clearing the rules takes the runner away again.
  await endFight(a, A);
  await openPage(a, A, 'Rules');
  await pickRules(a, 'No rules');
  assert(await ok(b, () => !window.__ct.session.system()) && await ok(a, () => !document.querySelector('[data-scripts]')), 'clearing the rules clears the question too');
  await leavePrep(a);
  await a.evaluate(([id, n]) => { const { store } = window.__ct; const { cn: _c, ini: _i, n: _n, fx: _f, ...v } = store.get(`m:${id}`); store.set(`m:${id}`, { ...v, n: n ?? '', hp: 19, mhp: 20 }); }, [HERO, name]);
});

// ---- boards: the GM prepares a second map alone, then brings everyone over ----
await section('boards', async () => {
  await rest(a); await rest(b);
  const skyOf = (page) => page.evaluate(() => JSON.parse(window.__ct.board.skySig)[0]);
  const [blocks, minis] = [await count(a, 'b:'), await count(a, 'm:')];
  const boardRows = () => a.evaluate(() => [...document.querySelectorAll('#app .drawer .line input[aria-label="Board name"]')].map((i) => `${i.value}${i.parentElement.classList.contains('now') ? '*' : ''}${i.parentElement.querySelector('small') ? '+' : ''}`).join());
  await A.slot('table');
  await drawerButton(a, 'New board');
  assert(await ok(a, () => window.__ct.session.here() !== '' && [...window.__ct.store.keys('b:')].length === 0) && await boardRows() === 'Main+,Board 2*', `a new board opens empty, for the GM alone: the list marks where the GM is and where the players are (${await boardRows()})`);
  await closeDrawer(a);
  await a.evaluate(() => window.__ct.store.set('b:0,0,0', { i: 'stone' }));
  await b.waitForTimeout(600 * SLOW);
  // Each board has its own atmosphere: night falls on the new one, and only there.
  await a.evaluate(() => window.__ct.store.set('at:sky', 'night'));
  assert(await ok(a, () => JSON.parse(window.__ct.board.skySig)[0] === 'night'), 'the GM sets the sky of the board being prepared');
  assert((await count(b, 'b:')) === blocks && await b.evaluate(() => window.__ct.session.here() === '' && [...window.__ct.store.entries.keys()].some((k) => k.startsWith('@'))), 'players stay on their board while the GM builds another');
  await A.slot('table');
  assert(await a.evaluate(() => { const rows = [...document.querySelectorAll('#app .drawer .line')].filter((r) => r.querySelector('input[aria-label="Board name"]')); const row = (n) => rows.find((r) => r.querySelector('input').value === n); return row('Board 2')?.classList.contains('now') && /players here/.test(row('Main')?.textContent ?? ''); }), 'the Menu says where the GM is looking and where the players are');
  await closeDrawer(a);
  await A.slot('table');
  await a.click('#app .drawer .line.now button[title="Bring everyone here"]');
  assert(await ok(b, () => [...window.__ct.store.keys('b:')].length === 1 && window.__ct.board.minis.size === 0) && await shows(b, 1), 'the GM brings everyone to the new board');
  assert(await ok(b, () => { const c = document.querySelector('#app .title-card'); return !c.hidden && c.textContent.includes('Board 2'); }, undefined, 3000), 'and the player sees its name over the scene as they arrive');
  assert(await ok(b, () => JSON.parse(window.__ct.board.skySig)[0] === 'night' && window.__ct.store.get('set:sky') === null), 'and its atmosphere comes with it');
  await closeDrawer(a);
  await A.slot('table');
  await a.evaluate(() => [...document.querySelectorAll('#app .drawer .line')].find((r) => r.querySelector('input[aria-label="Board name"]')?.value === 'Main').querySelector('button[title="Bring everyone here"]').click());
  assert(await ok(b, ([n, m]) => [...window.__ct.store.keys('b:')].length === n && window.__ct.board.minis.size === m, [blocks, minis]), 'and, from the Menu, back to the main one, with everything still there');
  assert(await skyOf(b) === 'day' && await skyOf(a) === 'day', 'where the sky is as it was');
  await closeDrawer(a);
  // Deleting is asked in the drawer itself (nothing pops up), and takes the board's contents with it.
  const removeBoard = async () => {
    await A.slot('table');
    await a.click('#app .drawer button[title="Delete this board"]');
    await a.click('#app .drawer button:has-text("and everything on it")');
  };
  await removeBoard();
  assert(await ok(a, () => document.querySelectorAll('#app .drawer .line input[aria-label="Board name"]').length === 1 && [...window.__ct.store.keys('bd:')].length === 0)
    && await ok(b, () => [...window.__ct.store.entries.entries()].every(([k, e]) => !k.startsWith('@') || e.v === null)) && !dialogs.length, 'a deleted board leaves the list at once, and takes its contents with it; nothing was asked in a dialog');
  // A copy of a board keeps its atmosphere.
  await a.evaluate(() => window.__ct.store.set('at:sky', 'dusk'));
  await drawerButton(a, 'Copy this one');
  assert(await ok(a, () => { const { store, board, session } = window.__ct; return session.here() !== '' && [...store.entries.keys()].some((k) => /^@.+\/at:sky$/.test(k)) && store.get('at:sky') === 'dusk' && JSON.parse(board.skySig)[0] === 'dusk'; })
    && (await count(a, 'b:')) === blocks, 'a copied board keeps its atmosphere and its pieces');
  await closeDrawer(a);
  await removeBoard();
  await ok(a, () => window.__ct.session.here() === '');
  await a.evaluate(() => window.__ct.store.set('at:sky', null));
  assert(await ok(a, () => document.querySelectorAll('#app .drawer .line input[aria-label="Board name"]').length === 1 && window.__ct.session.here() === '') && await ok(b, () => JSON.parse(window.__ct.board.skySig)[0] === 'day'), 'and deleting the copy brings the GM back');
  await closeDrawer(a);
});

// ---- copy an area and paste it elsewhere ----
await section('paste', async () => {
  await rest(a); await rest(b);
  const blocks = await count(a, 'b:');
  await lookAt(a, 1.5, 0, 1.5);
  await A.slot('build');
  const two = await a.evaluate(() => { const ks = [...window.__ct.store.keys('b:')].slice(0, 2); window.__ct.board.pick(ks); return ks; });
  await A.slot('more');
  await drawerButton(a, 'Copy');
  await A.slot('done');
  await A.slot('place');
  await a.fill('#app .drawer input[type=search]', 'Copied');
  await a.click('#app .drawer .tile[title="Copied area"]');
  assert(await ok(a, () => window.__ct.board.slab?.cells.length === 2 && window.__ct.board.brush === 'paste') && /^hand,/.test(await A.slots()), `Copy keeps the selection as a slab, and the library puts it in hand (${two}; ${await A.slots()})`);
  await A.tapAt(await A.at(3.5, 0, 3.5));
  assert(await ok(b, (n) => [...window.__ct.store.keys('b:')].length === n + 2, blocks), 'pasting stamps the slab for everyone');
  await undo(a);
  assert(await ok(b, (n) => [...window.__ct.store.keys('b:')].length === n, blocks), 'one Undo removes the whole paste');
  await A.slot('done');
  await A.slot('play');
});

// ---- atmosphere: every soundscape starts without error, and the choice reaches the table ----
await section('atmosphere', async () => {
  await rest(a); await rest(b);
  const chip = (text) => a.click(`#app .drawer .chips button:text-is("${text}")`);
  await A.slot('table');
  // (The soundscapes are recipes in public/sounds, loaded after the table is up: the chips are whatever arrived.)
  for (const name of ['Wind', 'Campfire', 'Cave', 'Calm', 'Battle', 'Sea', 'Rain']) {
    await chip(name);
    await a.waitForTimeout(350);
  }
  // The sky is the bare table's: a panorama brings its own light (below).
  await a.click('#app .drawer .panos .pano[data-pano="table"]');
  await chip('Night');
  const playing = await a.evaluate(() => window.__ct.sound.playing);
  assert(await ok(b, () => window.__ct.store.get('at:amb') === 'rain' && window.__ct.store.get('at:sky') === 'night') && ['rain', 'off'].includes(playing), `sky and soundscape, picked in the Menu, are shared (this device is playing: ${playing})`);
  // The world round the table: a panorama, one tap on its card, shared, drawn, and lighting the scene.
  const world = (id) => a.click(`#app .drawer .panos .pano[data-pano="${id}"]`);
  await world('alps_field');
  assert(await ok(b, () => { const { store, board } = window.__ct, u = board.worldView.mesh.material.uniforms; return store.get('at:world') === 'alps_field' && board.world?.id === 'alps_field' && board.worldView.mesh.visible && u.uLoaded.value === 1 && u.uTiled.value === 1 && board.ground.material.type === 'ShadowMaterial'; }),
    'a panorama picked in the Menu is shared, drawn round the table with its ground under it, and the table top only takes shadows');
  assert(await a.evaluate(() => !document.querySelector('#app .drawer .chips button[aria-pressed]:is(:text-is("Day"), :text-is("Dusk"))') && ![...document.querySelectorAll('#app .drawer .hint')].some((x) => x.textContent === 'Sky')), 'under a panorama the Menu offers no sky: the photo brings its own light');
  await world('table');
  assert(await ok(b, () => { const { board } = window.__ct; return board.world === null && !board.worldView.mesh.visible && board.ground.material.type === 'MeshStandardMaterial'; }), 'the bare table has no world round it, and its wood back');
  await closeDrawer(a);
  // A theme: one tap sets the whole mood for everyone and brings its pieces to the front of the library.
  const tapTheme = async (id) => { await openPage(a, A, 'Theme'); await a.click(`#prepBody .card[data-theme="${id}"]`); };
  await tapTheme('vampire');
  assert(await ok(b, () => { const s = window.__ct.store; return s.get('at:theme')?.id === 'vampire' && s.get('at:sky') === 'night' && s.get('at:season') === 'winter' && s.get('at:amb') === 'crypt' && s.get('at:world') === 'dikhololo_night'; })
    && await ok(a, () => document.querySelector('#prepBody .card.on')?.dataset.theme === 'vampire'), 'picking a theme in Prep → Theme sets sky, season and soundscape for the board');
  await leavePrep(a);
  // The vampires' soundscape is a recipe the theme carries, not one of the app's: it is offered by its own name and played, on every device.
  await a.waitForTimeout(350);
  await A.slot('table');
  const crypt = await a.evaluate(() => ({ button: [...document.querySelectorAll('#app .drawer .chips button')].some((b) => b.textContent === 'Crypt' && b.classList.contains('on')), playing: window.__ct.sound.playing }));
  assert(crypt.button && crypt.playing === (playing === 'rain' ? 'crypt' : 'off') && await ok(b, () => window.__ct.sound.knows('crypt')),
    `a theme's own soundscape is listed and plays (this device is playing: ${crypt.playing})`);
  await a.evaluate(() => { for (const fx of ['clack', 'thud', 'ping', 'emote:cheer', 'emote:shrug']) window.__ct.sound[fx.startsWith('emote') ? 'emote' : fx](fx.includes(':') ? fx.split(':')[1] : 0.5); });
  // The theme's own look is data too: its light, haze, grade and dice reach everyone (the grade only where the finished look is drawn).
  // Its light and haze are for the bare table (a panorama lights the scene itself): stand the board on it.
  await a.evaluate(() => window.__ct.session.setWorld('table'));
  const lookOf = (page) => page.evaluate(() => {
    const { board } = window.__ct, u = board.look?.grade.uniforms;
    return { near: board.scene.fog.near, fog: board.scene.fog.color.getHexString(), sun: board.sun.intensity, sat: u ? u.uSat.value : null, dice: board.dice.look };
  });
  assert(await ok(b, () => window.__ct.board.scene.fog.near === 18), 'a theme brings its own haze');
  let themed = await lookOf(b);
  assert(themed.fog === '0b1020' && themed.sun === 1.1 && [null, 0.62].includes(themed.sat) && themed.dice.body === '#5c0f1a' && themed.dice.ink === '#e8dcc0', `and its own light, grade and dice ${JSON.stringify(themed)}`);
  await chip('Dusk');
  assert(await ok(b, () => window.__ct.board.scene.fog.near === 60), 'under another sky the theme\'s light and haze step aside');
  themed = await lookOf(b);
  assert(themed.sun === 2.3 && [null, 0.62].includes(themed.sat) && themed.dice.body === '#5c0f1a', `while its grade and dice stay ${JSON.stringify(themed)}`);
  await chip('Night');
  await closeDrawer(a);
  await tapTheme('vampire');
  assert(await ok(b, () => window.__ct.store.get('at:theme') === '' && window.__ct.store.get('at:sky') === 'night' && window.__ct.board.scene.fog.near === 60), 'tapping it again lets go of the theme and keeps the mood');
  await leavePrep(a);
  themed = await lookOf(b);
  assert(themed.sun === 0.75 && [null, 0.9].includes(themed.sat) && themed.dice.body === undefined, `and the picture is the plain night again ${JSON.stringify(themed)}`);
  await A.slot('table');
  assert(await ok(a, () => ![...document.querySelectorAll('#app .drawer .chips button')].some((b) => b.textContent === 'Crypt') && !window.__ct.sound.knows('crypt') && window.__ct.sound.playing === 'off'), 'and its soundscape goes with it');
  await chip('Day');
  await chip('Silence');
  await closeDrawer(a);
  await a.evaluate(() => { window.__ct.store.set('at:season', 'summer'); window.__ct.store.set('at:glow', 1); }); // (season and firelight have no control of their own in the chrome, only a theme's: put back by hand)
  assert(await ok(b, () => { const s = window.__ct.store; return s.get('at:sky') === 'day' && s.get('at:amb') === 'off' && s.get('at:season') === 'summer'; }), 'Day and Silence in the Menu put the mood back');
});

// ---- Make your own theme (ui/themeEditor.ts): start from one that ships, tweak it, and everyone watches it change ----
await section('theme', async () => {
  await rest(a); await rest(b);
  await openPage(a, A, 'Theme');
  await a.click('[data-edit="vampire"]');
  await a.waitForSelector('#ted');
  const ownTheme = await a.evaluate(() => window.__ct.store.get('at:theme'));
  assert(/^[a-z0-9]{10}:vampires$/.test(ownTheme.id) && ownTheme.id.startsWith(await a.evaluate(() => window.__ct.store.me)) && ownTheme.name === 'My Vampires'
    && await ok(b, (id) => window.__ct.store.get('at:theme')?.id === id && window.__ct.store.get('at:sky') === 'night' && window.__ct.board.sun.intensity === 1.1, ownTheme.id),
    `Customise puts a copy on the board at once, under an id of the GM's own (${ownTheme.id})`);
  await a.fill('#ted [data-dial="sunI"]', '2.5');
  await a.fill('#ted [data-dial="near"]', '7');
  // Firelight: the GM's dial reaches everyone, and at zero the lamps are out.
  await a.evaluate(() => { window.__ct.store.set('b:6,0,6', { i: 'stone' }); window.__ct.store.set('b:6,1,6', { i: 'torch' }); });
  await a.fill('#ted [data-dial="glow"]', '2');
  assert(await ok(b, () => window.__ct.store.get('at:glow') === 2 && window.__ct.board.lamps.some((l) => l.intensity > 15)), 'the editor\'s Firelight dial turns the lamps up for everyone');
  await a.fill('#ted [data-dial="glow"]', '0');
  assert(await ok(b, () => window.__ct.board.lamps.length > 0 && window.__ct.board.lamps.every((l) => l.intensity === 0)), 'and at zero puts them out');
  await a.fill('#ted [data-dial="glow"]', '1');
  await a.evaluate(() => { window.__ct.store.set('b:6,1,6', null); window.__ct.store.set('b:6,0,6', null); });
  await a.click('#tedTabs [data-tab="dice"]');
  await a.click('#ted [data-colour="body"]');
  await a.click('#ted [data-swatch="#3dd68c"]');
  await a.fill('#ted [data-dial="metal"]', '0.8');
  assert(await a.evaluate(() => { const { board } = window.__ct; return board.sun.intensity === 2.5 && board.scene.fog.near === 7 && board.dice.look.body === '#3dd68c'; }), 'the editor shows each change on its own device at once');
  assert(await ok(b, () => { const { board } = window.__ct; return board.sun.intensity === 2.5 && board.scene.fog.near === 7 && board.scene.fog.far === 90 && board.dice.look.body === '#3dd68c' && board.dice.look.metal === 0.8 && board.dice.look.ink === '#e8dcc0'; }),
    'and the other player\'s board follows: sun strength, haze and dice');
  await A.shot('theme-editor-phone');
  // Pieces: one off the shelf, another found by searching the whole library.
  await a.click('#tedTabs [data-tab="pieces"]');
  await a.click('.tedStrip[data-shelf="props"] [data-piece="coffin"]');
  await a.click('#ted [data-remove="coffin"]');
  await a.click('#ted [data-add="props"]');
  await a.fill('#tedQ', 'barr');
  const found = await a.evaluate(() => [...document.querySelectorAll('#tedGrid .tile')].map((t) => t.dataset.piece));
  await a.click('#tedGrid [data-piece="barrel"]');
  const marked = await a.evaluate(() => document.querySelector('#tedGrid [data-piece="barrel"]').classList.contains('on') && /^15 of 24/.test(document.querySelector('#tedCount').textContent));
  await a.goBack();
  await a.waitForSelector('#ted');
  assert(found.join() === 'barrel' && marked && await ok(b, () => { const p = window.__ct.store.get('at:theme')?.pieces.props ?? []; return !p.includes('coffin') && p.at(-1) === 'barrel'; }),
    `a piece is taken off the theme's shelf and another, found by search, added (${found})`);
  // Undo and redo walk the session, for everyone.
  await a.click('#tedUndo');
  assert(await ok(b, () => !window.__ct.store.get('at:theme').pieces.props.includes('barrel')), 'undo takes the last change back, for everyone');
  await a.click('#tedRedo');
  assert(await ok(b, () => window.__ct.store.get('at:theme').pieces.props.includes('barrel')), 'and redo brings it again');
  // About: its name, its size, a code to share, and a place among this device's own themes.
  await a.click('#tedTabs [data-tab="about"]');
  await a.fill('#ted [data-field="name"]', 'Blood moon');
  await a.click('#ted [data-act="share"]');
  await a.waitForFunction(() => document.querySelector('#ted [data-field="share"]')?.value.startsWith('cottontale-theme:'));
  const themeCode = await a.inputValue('#ted [data-field="share"]');
  await a.click('#ted [data-act="save"]');
  const about = await a.evaluate(() => ({ bytes: +document.querySelector('#tedSize').dataset.bytes, saved: JSON.parse(localStorage.getItem('cottontale:themes')).map((t) => t.name) }));
  assert(about.bytes > 500 && about.bytes < 16384 && about.saved.join() === 'Blood moon' && await ok(b, () => window.__ct.store.get('at:theme')?.name === 'Blood moon'),
    `the theme has a name, a size (${about.bytes} bytes), a share code (${themeCode.length} characters) and is saved on this device`);
  await a.evaluate(() => window.__ct.ui.prep.close());
  await a.waitForFunction(() => document.querySelector('#prepPages').hidden && !!document.querySelector('#app .dock .slot')?.offsetParent);
  // The GM's library: the theme's shelf is the changed one.
  await A.slot('build');
  await A.slot('place');
  const shelfNow = await a.evaluate(() => {
    const head = [...document.querySelectorAll('#app .drawer .tiles h3')].find((x) => x.textContent.includes('Blood moon')), keys = [];
    for (let e = head?.nextElementSibling; e && e.tagName !== 'H3'; e = e.nextElementSibling) keys.push(e.dataset.key);
    return { shelf: head?.textContent, things: keys.filter((k) => k.startsWith('p_')) };
  });
  assert(shelfNow.shelf?.includes('Blood moon') && shelfNow.things.at(-1) === 'p_barrel' && !shelfNow.things.includes('p_coffin') && shelfNow.things.includes('p_tombstone'), `the library's theme shelf shows the changed pieces ${JSON.stringify(shelfNow)}`);
  await closeDrawer(a);
  await rest(a);
  // The code, pasted by another GM into another board: that board gets the theme, this one keeps its own.
  await b.evaluate(() => window.__ct.store.set(`gm:${window.__ct.store.me}`, true));
  await b.waitForFunction(() => !document.body.classList.contains('player'));
  await b.evaluate(() => window.__ct.session.newBoard(false));
  await b.waitForFunction(() => window.__ct.session.here() !== '' && window.__ct.store.get('at:theme') === null);
  await rest(b); // (an empty board offers its GM "Start with…": put away)
  await openPage(b, B, 'Theme');
  await b.click('#prepBody [data-act="import"]');
  await b.fill('#prepBody [data-field="code"]', 'nonsense');
  await b.click('#prepBody [data-act="use"]');
  await b.waitForFunction(() => /not a theme code/.test(document.querySelector('#prepBody .tedBox').textContent));
  await b.fill('#prepBody [data-field="code"]', `Here you go: ${themeCode}`);
  await b.click('#prepBody [data-act="use"]');
  const imported = await ok(b, (id) => { const { store, board } = window.__ct, t = store.get('at:theme'); return t?.id === id && t.name === 'Blood moon' && board.sun.intensity === 2.5 && board.dice.look.body === '#3dd68c' && document.querySelector('.card.on')?.dataset.theme === id; }, ownTheme.id);
  const elsewhere = await ok(a, () => [...window.__ct.store.entries].filter(([k, e]) => /^@.+\/at:theme$/.test(k) && e.v?.name === 'Blood moon').length === 1);
  assert(imported && elsewhere && await a.evaluate(() => window.__ct.store.get('at:theme')?.name === 'Blood moon'), `a share code pasted on another device becomes the theme of the board that device is on (there: ${imported}, seen from here: ${elsewhere})`);
  await b.evaluate(() => { const { session, ui, store } = window.__ct; ui.prep.close(); session.deleteBoard(session.here()); store.set(`gm:${store.me}`, null); });
  await a.evaluate(() => { const s = window.__ct.store; s.set('at:theme', ''); for (const [k, v] of [['sky', 'day'], ['season', 'summer'], ['glow', 1], ['amb', 'off']]) s.set(`at:${k}`, v); });
  assert(await ok(b, () => document.body.classList.contains('player') && window.__ct.session.here() === '' && window.__ct.store.get('at:theme') === '' && JSON.parse(window.__ct.board.skySig)[0] === 'day' && window.__ct.board.dice.look.body === undefined), 'and the table is as it was');
});

// ---- scenes from presets, pieces from packs ----
await section('pieces', async () => {
  await rest(a); await rest(b);
  // A scene from a preset that is nothing but data (public/gens/cove.json): it is built, and the other player gets it.
  const beforeCove = await count(a, 'b:');
  await A.slot('build');
  await A.slot('table');
  await drawerButton(a, 'New scene');
  const offered = await a.evaluate(() => [...[...document.querySelectorAll('#app .drawer .chips')].find((r) => [...r.children].some((x) => x.textContent === 'Pirate cove')).children].map((x) => x.textContent));
  await drawerButton(a, 'Pirate cove');
  const labels = await a.evaluate(() => [...document.querySelectorAll('#app .drawer .slider span')].map((e) => e.textContent).join());
  await drawerButton(a, 'Build it');
  const cove = await ok(b, () => {
    const s = window.__ct.store, ids = [...s.keys('b:')].map((k) => s.get(k).i);
    return s.get('gen')?.o.theme === 'cove' && ids.length > 200 && ids.includes('palm') && ids.filter((i) => i === 'sand').length > 50 && ids.filter((i) => i === 'water').length > 20;
  });
  assert(cove && labels === 'Size,Growth,Dunes' && ['Wilderness', 'Dungeon', 'Cave', 'Tavern', 'Pirate cove', 'Crypt', "Ship's hold"].join() === offered.join(), `a preset from a file, picked in Make, builds a scene that reaches the other player (${offered.join(', ')}; sliders: ${labels})`);
  await closeDrawer(a);
  await undo(a);
  assert(await ok(b, (n) => [...window.__ct.store.keys('b:')].length === n && !window.__ct.store.get('gen'), beforeCove), 'and one Undo takes it away again');

  // Pieces from a pack (see registry.ts): a board can name ones this device does not have. They
  // stand as plain markers, and become the real thing when the pack registers.
  await a.evaluate(() => {
    const s = window.__ct.store;
    s.set('b:9,0,9', { i: 'ada:moonrock' });
    s.set('b:10,0,9', { i: 'ada:keg', r: 1 });
    s.set('m:robot', { x: 11, y: 0, z: 9, k: 'ada:robot', c: '#e5484d', n: 'R2', r: 0, s: 1 });
  });
  const standins = () => { const { board } = window.__ct; return ['b:9,0,9', 'b:10,0,9'].every((k) => board.props.get(k)?.userData.pending) && board.minis.has('robot') && !board.layers.has('ada:moonrock'); };
  assert(await ok(a, standins) && await ok(b, standins), 'pieces nobody here has are drawn as stand-ins');
  await a.evaluate(() => {
    const { registry, catalog } = window.__ct;
    registry.registerPack('ada', {
      blocks: { moonrock: { name: 'Moon rock', color: '#9999aa' } },
      props: { keg: { name: 'Keg', icon: '🛢️', make: () => catalog.PROPS.barrel.make() } },
      minis: { robot: { name: 'Robot', icon: '🤖', height: 1, make: () => catalog.MINIS.knight.make() } },
      shelves: { blocks: { Terrain: ['moonrock'] }, props: { Space: ['keg'] }, minis: { Heroes: ['robot'] } },
    });
  });
  assert(await ok(a, () => { const { board } = window.__ct; return board.layers.get('ada:moonrock')?.cells.size === 1 && !board.props.has('b:9,0,9') && board.props.get('b:10,0,9')?.userData.pending === undefined && !board.minis.get('robot').group.children[0].children[2].material.transparent; }), 'when the pack registers they stand up as themselves');
  /** The library's shelves, each with the keys of its tiles. */
  const library = () => a.evaluate(() => {
    const out = {};
    let name = '';
    for (const e of document.querySelector('#app .drawer .tiles').children) { if (e.tagName === 'H3') out[(name = e.textContent)] = []; else if (e.dataset.key && name) out[name].push(e.dataset.key); }
    return out;
  });
  await A.slot('place');
  let lib = await library();
  assert(lib.Space?.join() === 'p_ada:keg' && lib.Ground?.includes('b_ada:moonrock') && Object.values(lib).some((keys) => keys.includes('m_ada:robot')), `and take their place on the library's shelves: a thing on a shelf of its own, a block with the ground, a figure with the figures (${Object.keys(lib).join(', ')})`);
  await a.click('#app .drawer .tile[data-key="p_ada:keg"]');
  assert(await ok(a, () => window.__ct.board.brush === 'ada:keg' && window.__ct.session.armed() && !window.__ct.ui.drawer.id) && (await A.slots()).startsWith('hand,'), 'a tap takes a pack\'s piece in hand like any other');
  await a.evaluate(() => window.__ct.registry.unregisterPack('ada'));
  assert(await ok(a, standins) && await ok(b, standins), 'a pack that leaves leaves stand-ins on the board');
  assert(await ok(a, () => !window.__ct.board.brush.includes(':') || !window.__ct.session.armed()) && await ok(a, () => !window.__ct.session.armed()) && await ok(a, () => [...document.querySelectorAll('#app .dock .slot')].map((x) => x.dataset.slot).join() === 'play,area,place,land,erase,table'), `and takes its piece out of the hand: the dock is Build's own again (${await A.slots()})`);
  await A.slot('place');
  lib = await library();
  assert(!lib.Space && !Object.values(lib).some((keys) => keys.some((k) => k.includes('ada:'))) && lib.Ground?.length > 0, 'and off the shelves');
  await closeDrawer(a);
  await a.evaluate(() => { const s = window.__ct.store; for (const k of ['b:9,0,9', 'b:10,0,9', 'm:robot']) s.set(k, null); });
  await rest(a);
});

// ---- the GM steps down; a big edit; a late joiner gets everything from relay snapshots ----
await section('late', async () => {
  await rest(a); await rest(b);
  await A.slot('table');
  await drawerButton(a, 'Stop being the GM');
  assert(await ok(b, () => !document.body.classList.contains('player')) && await B.slots() === 'build,dice,ruler,fog,fight,table', `when the GM steps down the table is free play again: the player gets the whole dock (${await B.slots()})`);
  await closeDrawer(a);
  await A.slot('build');
  await A.slot('table');
  await drawerButton(a, 'New scene');
  await drawerButton(a, 'Starter scene');
  await a.waitForFunction(() => [...window.__ct.store.keys('b:')].length > 400);
  const total = await count(a, 'b:');
  await b.waitForFunction((n) => [...window.__ct.store.keys('b:')].length === n, total);
  assert(total > 400, `the starter scene, from Menu → New scene, synced live (${total} cells)`);
  await a.evaluate(() => window.__ct.net.snapshot());
  await A.shot('starter-phone');
  const walls = await count(a, 'w:'), figures = await count(a, 'm:');
  assert(walls > 20, `the starter cottage stands on edge walls (${walls})`);
  await a.context().close();
  await b.context().close();
  const c = await join('Cy', ROOM);
  await c.waitForFunction((n) => [...window.__ct.store.keys('b:')].length === n, total);
  assert((await count(c, 'm:')) === figures && (await count(c, 'w:')) === walls, 'late joiner restored the whole table from snapshots');
  await c.context().close();
});

// ---- scatter: loose pieces poured out by one player fall, and come to rest, the same for everyone ----
await section('scatter', async () => {
  const sa = await join('Sy', 'scatter-1234', phone('portrait')), sb = await join('Sol', 'scatter-1234');
  await sa.waitForFunction(() => window.__ct.net.peers.size === 1);
  await sb.waitForFunction(() => window.__ct.net.peers.size === 1);
  const S = await hands(sa);
  const DRAWN = () => [...window.__ct.board.loose.swarms.values()].reduce((n, s) => n + s.swarm.mesh.count, 0);
  const lying = (page) => page.evaluate(() => [...window.__ct.store.keys('l:')].sort().map((k) => JSON.stringify(window.__ct.store.get(k))));
  // The peer keeps watch: did it see the fall, and how many pieces did it ever draw at once?
  await sb.evaluate(`window.__watch = { most: 0, fell: false }; setInterval(() => { const w = window.__watch; w.fell ||= window.__ct.board.loose.playing.length > 0; w.most = Math.max(w.most, (${DRAWN})()); }, 16)`);
  await S.slot('build');
  await S.slot('place');
  const chips = await sa.evaluate(() => { const h = [...document.querySelectorAll('#app .drawer .tiles h3')].find((x) => x.textContent === 'Scattered'), out = []; for (let e = h?.nextElementSibling; e && e.tagName !== 'H3'; e = e.nextElementSibling) out.push(e.title); return out.join(); });
  await sa.click('#app .drawer .tile[title="Rubble"]');
  const many = await sa.evaluate(() => document.querySelector('#app .dock [data-slot="count"]')?.textContent);
  assert(/^Rubble,Coins,Bones/.test(chips) && many === '× 6', `the library has a shelf of loose pieces to scatter, six at a pour (${chips}; ${many})`);
  assert(await sa.evaluate(() => window.__ct.board.brush === 'pour' && !window.__ct.ui.drawer.id) && (await S.slots()).startsWith('hand,'), `picking one puts the scatter brush in hand (${await S.slots()})`);
  await S.tapAt([180, 300]);
  const settled = await ok(sb, () => [...window.__ct.store.keys('l:')].length === 6 && window.__ct.board.loose.playing.length === 0 && window.__ct.board.loose.pieces.size === 6, undefined, 120000);
  const [la, lb] = [await lying(sa), await lying(sb)];
  const watch = await sb.evaluate(() => window.__watch);
  const whole = lb.every((v) => { const o = JSON.parse(v); return [...o.p, ...o.q].every(Number.isInteger) && o.p[1] >= 0 && o.p[1] < 100; });
  assert(settled && la.join() === lb.join() && whole, `six pieces poured by a tap lie in the same whole-number poses for both players (${settled}, ${lb.length})`);
  assert(watch.fell && watch.most === 6 && await sb.evaluate(`(${DRAWN})() === 6`), `the peer watched them fall, and never drew a piece twice (most ${watch.most})`);
  await S.shot('scatter-phone');
  const still = await sa.evaluate(async () => { // an idle table with loose pieces on it draws nothing
    const { board } = window.__ct;
    await new Promise((r) => setTimeout(r, 600));
    const before = board.renderer.info.render.frame;
    await new Promise((r) => setTimeout(r, 400));
    return board.renderer.info.render.frame - before;
  });
  const solid = await sa.evaluate(() => { const { board } = window.__ct, p = [...board.loose.pieces.values()][0].p; return board.solidsNear(p, 1).filter((s) => s.q).length; });
  assert(still === 0 && solid >= 1, `resting pieces cost no frames (${still}) and are solid to dice (${solid} near)`);
  // Under the GM's fog a piece is neither drawn nor solid for a player.
  await sa.evaluate(() => window.__ct.session.setGM(true));
  await sb.waitForFunction(() => document.body.classList.contains('player'));
  const fogged = await sa.evaluate(() => {
    const { board, store } = window.__ct, p = [...board.loose.pieces.values()][0].p, cell = [Math.floor(p[0]), Math.floor(p[2])];
    store.set(`f:${cell[0]},${cell[1]}`, true);
    return { cell, n: [...board.loose.pieces.values()].filter((v) => Math.floor(v.p[0]) === cell[0] && Math.floor(v.p[2]) === cell[1]).length };
  });
  const hid = await ok(sb, `(${DRAWN})() === ${6 - fogged.n} && !window.__ct.board.solidsNear([${fogged.cell[0] + 0.5}, 0, ${fogged.cell[1] + 0.5}], 0.5).some((s) => s.q)`);
  assert(hid && fogged.n >= 1 && await sa.evaluate(`(${DRAWN})() === 6`), `fog hides the ${fogged.n} piece(s) under it from the player, not from the GM`);
  // A player cannot pour, and a pour sent by one is not played.
  await sb.evaluate(() => window.__ct.net.send({ y: 'pour', bd: '', t: { o: [0, 0, 0], i: 'coin', ids: ['zz'], n: 1, q: [[0, 500, 0, 0, 0, 0, 1000]] } }));
  await sb.waitForTimeout(600 * SLOW);
  assert((await lying(sb)).length === 6 && await sa.evaluate(() => window.__ct.board.loose.playing.length === 0 && window.__ct.board.loose.count === 6)
    && await sb.evaluate(() => document.body.classList.contains('player') && !document.querySelector('#app .dock [data-slot="build"]')), 'only the GM pours: a player has no Build, and a pour sent by one is not played');
  await sa.evaluate(() => { const { store } = window.__ct; for (const k of [...store.keys('f:')]) store.set(k, null); });
  // The eraser takes the pieces under the finger; undo puts them back, and a pour is one undo step.
  await S.slot('done');
  await S.slot('erase');
  assert(await sa.evaluate(() => window.__ct.board.brush === 'erase' && window.__ct.session.armed()), 'Done puts the scatter down, and Erase takes up the eraser');
  const p = await sa.evaluate(() => [...window.__ct.board.loose.pieces.values()][0].p);
  await S.tapAt(await S.at(p[0], p[1], p[2]));
  const erased = await ok(sb, () => { const n = [...window.__ct.store.keys('l:')].length; return n >= 1 && n < 6; });
  await undo(sa);
  const back = await ok(sb, () => [...window.__ct.store.keys('l:')].length === 6);
  await undo(sa);
  const gone = await ok(sb, `[...window.__ct.store.keys('l:')].length === 0 && (${DRAWN})() === 0`);
  assert(erased && back && gone, `the eraser removes loose pieces, Undo returns them, and a whole pour undoes as one (${erased}, ${back}, ${gone})`);
  await sa.context().close();
  await sb.context().close();
});

await finish();
