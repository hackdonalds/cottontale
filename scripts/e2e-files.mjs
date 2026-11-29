// End-to-end check of the GM's own files, on the chrome (src/app.ts): files without a server
// (src/blob.ts), the table's own sounds (Prep → Sound, the Menu), the GM's own pieces
// (Prep → Import and Packs: pictures as standees) and 3D models, and the library that shows them.
// Carried over from the last quarter of scripts/e2e.mjs, which drove the old chrome (`?ui=1`).
//   npm run build && node scripts/e2e-files.mjs
import { readFileSync } from 'node:fs';
import { start, hands, SLOW, SHOTS, wavFile, chooseFile, TOKEN, STATUE, CRATE, HUGE, DENSE } from './e2e-lib.mjs';

const { BLOSSOM, join, assert, finish } = await start({ port: 4530, blossom: true });
const server = `http://localhost:${BLOSSOM}`;

const ok = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: timeout * SLOW }).then(() => true, () => false);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/files-${name}.png` }); };
/** Two people at one table, each seeing the other. */
async function pair(nameA, nameB, room) {
  const a = await join(nameA, room), b = await join(nameB, room);
  await a.waitForFunction(() => window.__ct.net.peers.size === 1);
  await b.waitForFunction(() => window.__ct.net.peers.size === 1);
  return [a, b];
}
/** The Table drawer, opened by its slot of the dock (left open if it already is). */
async function tableDrawer(page) {
  if (await page.evaluate(() => window.__ct.ui.drawer.id !== 'table')) await page.click('#app .dock [data-slot="table"]');
  await page.waitForSelector('#app .drawer h3');
}
/** A Prep page the way a GM gets there: Table, then its row under "Prepare". */
async function prepare(page, title) {
  await tableDrawer(page);
  await page.click(`#app .drawer .rowlink:has(b:text-is("${title}"))`);
  await page.waitForFunction(() => !document.querySelector('#prepPages').hidden);
}
/** This device's sound switch: Table → This device. */
async function soundSwitch(page) {
  await tableDrawer(page);
  await page.click('#app .drawer button:has-text("Sound:")');
}
/** Draw calls of one frame. */
const calls = (page) => page.evaluate(() => new Promise((done) => {
  const { board } = window.__ct, info = board.renderer.info, was = board.hooks.onView;
  info.autoReset = false;
  board.touched();
  info.reset();
  board.hooks.onView = () => { board.hooks.onView = was; was(); const n = info.render.calls; info.autoReset = true; done(n); };
}));
const lookDown = (page) => page.evaluate(() => { const { board } = window.__ct; board.camera.position.set(3, 7, 15); board.controls.target.set(3, 0, 3); });
/** The first-run drawer a new GM is offered is not what these checks are about: put it away. */
const gm = async (page, other) => {
  await page.evaluate((server) => { const { session, store, ui } = window.__ct; session.setGM(true); store.set('set:blossom', [server]); ui.drawer.close(); }, server);
  await other.waitForFunction(() => window.__ct.blobs.servers().length === 1 && document.body.classList.contains('player'));
  await page.waitForTimeout(300 * SLOW);
  await page.evaluate(() => window.__ct.ui.drawer.close());
};

// ---- files without a server (src/blob.ts): Blossom server, player to player, and a server that says no ----
{
  console.log('files without a server');
  const [a, b] = await pair('Fay', 'Gus', 'files-1234');
  /** Put pseudo-random bytes on a page; returns the reference, a checksum of the plain bytes and how the servers answered. */
  const put = (page, size, seed) => page.evaluate(async ([size, seed]) => {
    const bytes = new Uint8Array(size);
    for (let i = 0, x = seed; i < size; i++) bytes[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 16;
    const { blobs } = window.__ct;
    const ref = await blobs.put(bytes, 'image/png');
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join();
    return { ref, sum, outcomes: blobs.outcomes(ref.h) };
  }, [size, seed]);
  const fetched = (page, ref) => page.evaluate(async (ref) => {
    const { blobs } = window.__ct;
    const seen = [];
    const off = blobs.onProgress((h, loaded, total) => seen.push([h, loaded, total]));
    try {
      const [bytes, again] = await Promise.all([blobs.get(ref), blobs.get(ref)]); // asked twice, fetched once
      const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join();
      return { sum, n: bytes.length, same: again.length === bytes.length, via: blobs.source(ref.h), progress: seen.filter(([h]) => h === ref.h).length, last: seen.at(-1) };
    } catch (e) { return { error: String(e) }; } finally { off(); }
  }, ref);
  const servers = async (list) => {
    await a.evaluate((list) => window.__ct.store.set('set:blossom', list), list);
    await b.waitForFunction((n) => window.__ct.blobs.servers().length === n, list.length);
  };

  // (a) A server is configured and takes the blob: the other player gets it from there.
  await servers([server]);
  const one = await put(a, 50_000, 1);
  assert(one.outcomes.length === 1 && one.outcomes[0].ok && one.ref.s?.[0] === server && one.ref.n === 50_028 && /^[0-9a-f]{64}$/.test(one.ref.h),
    `a blob put with a Blossom server configured is accepted there (${JSON.stringify(one.outcomes)})`);
  const stored = await fetch(`${server}/${one.ref.h}`).then((r) => r.arrayBuffer());
  assert(stored.byteLength === one.ref.n, 'the server holds the ciphertext under its hash');
  const gotOne = await fetched(b, one.ref);
  assert(gotOne.sum === one.sum && gotOne.via === 'server' && gotOne.same && gotOne.progress > 0, `the other player gets identical bytes from the server (${JSON.stringify({ ...gotOne, sum: undefined })})`);
  assert((await fetched(b, one.ref)).via === 'cache', 'and finds it in the local cache the next time');
  const bad = await fetched(b, { ...one.ref, m: 'image/jpeg' });
  assert(/Error/.test(bad.error ?? ''), 'a reference that lies about the type is refused');

  // (b) No server at all: the blob travels from player to player (too big for the relay path, so WebRTC it is).
  await servers([]);
  const two = await put(a, 300_000, 2);
  assert(two.outcomes.length === 0 && !two.ref.s, 'with no server configured a blob is kept on the device only');
  const gotTwo = await fetched(b, two.ref);
  assert(gotTwo.sum === two.sum && gotTwo.via === 'peer' && gotTwo.progress > 10 && gotTwo.last?.[1] === two.ref.n,
    `with no server the other player gets it peer-to-peer over WebRTC (${JSON.stringify({ ...gotTwo, sum: undefined })})`);

  // (c) The server refuses the upload (too large for it): that is reported, not thrown, and the players pass it on themselves.
  await servers([server]);
  const three = await put(a, 250_000, 3);
  assert(three.outcomes.length === 1 && three.outcomes[0].ok === false && three.outcomes[0].status === 413 && /too large/i.test(three.outcomes[0].reason) && !three.ref.s,
    `a server that refuses the upload is reported, not thrown (${JSON.stringify(three.outcomes)})`);
  const gotThree = await fetched(b, three.ref);
  assert(gotThree.sum === three.sum && gotThree.via === 'peer', `and the blob still arrives, peer-to-peer (${gotThree.via ?? gotThree.error})`);

  // WebRTC unavailable (as behind strict NATs): a small blob goes through the relay in pieces, a big one fails cleanly.
  await servers([]);
  await b.evaluate(() => { window.__rtc = window.RTCPeerConnection; delete window.RTCPeerConnection; });
  const four = await put(a, 40_000, 4);
  const gotFour = await fetched(b, four.ref);
  assert(gotFour.sum === four.sum && gotFour.via === 'relay', `without WebRTC a small blob comes through the relay in pieces (${gotFour.via ?? gotFour.error})`);
  const five = await put(a, 100_000, 5);
  const gotFive = await fetched(b, five.ref);
  assert(/not available/.test(gotFive.error ?? ''), 'and a big one is reported as unavailable rather than hanging');
  await b.evaluate(() => { window.RTCPeerConnection = window.__rtc; });
  assert((await fetched(b, five.ref)).sum === five.sum, 'which works again once WebRTC is back');
  const url = await b.evaluate(async (ref) => {
    const { blobs } = window.__ct;
    const u = await blobs.objectUrl(ref);
    const n = (await (await fetch(u)).arrayBuffer()).byteLength;
    blobs.release(ref);
    await new Promise((r) => setTimeout(r, 50));
    return { n, revoked: await fetch(u).then(() => false, () => true) };
  }, one.ref);
  assert(url.n === 50_000 && url.revoked, 'objectUrl hands out the decrypted file and revokes it on release');
  await a.context().close();
  await b.context().close();
}

// ---- the table's own sounds (src/sounds.ts): a recording the GM adds plays on every device; the soundboard; the mixer ----
{
  console.log('the table\'s own sounds');
  const [a, b] = await pair('Ivy', 'Jo', 'sounds-1234');
  await a.evaluate((s) => window.__ct.store.set('set:blossom', [s]), server);
  await b.waitForFunction(() => window.__ct.blobs.servers().length === 1 && /localhost/.test(window.__ct.blobs.servers()[0]));
  // Browsers only make sound after a tap: one on each table.
  await a.mouse.click(640, 300);
  await b.mouse.click(640, 300);
  await tableDrawer(a);
  await a.click('#app .drawer button:has-text("Become the GM")');
  await b.waitForFunction(() => document.body.classList.contains('player'));
  assert(await a.evaluate(() => window.__ct.session.amGM() && document.body.classList.contains('gm')), 'Table → Become the GM makes this device the GM, and the other a player');
  const audio = await b.evaluate(() => window.__ct.sound.ctx?.state);
  assert(audio === 'running', `this browser makes sound (the player's audio is ${audio})`);
  // The player has sound switched off for now: nothing of the GM's may be fetched until it is on again.
  await soundSwitch(b);
  assert(await ok(b, () => window.__ct.sound.enabled === false && /Sound: off/.test(document.querySelector('#app .drawer').textContent)), 'the player switches sound off on their device (Table → This device)');

  await prepare(a, 'Sound');
  await a.waitForSelector('[data-add="track"]');
  const opened = await a.evaluate(() => ({ drawer: window.__ct.ui.drawer.id, title: document.querySelector('#prepTitle').textContent }));
  assert(opened.drawer === null && opened.title === 'Sound', `Table → Prepare → Sound opens the sound page, and the drawer makes way for it ${JSON.stringify(opened)}`);
  // Over budget: an effect of eleven seconds is refused in words, on the page, before anything is uploaded.
  await chooseFile(a, '[data-add="effect"]', { name: 'long.wav', mimeType: 'audio/wav', buffer: wavFile(11) });
  await a.waitForSelector('.sndMsg.bad');
  const refused = await a.evaluate(() => ({ msg: document.querySelector('.sndMsg.bad').textContent, draft: !!document.querySelector('[data-draft]'), n: window.__ct.sounds.list().length }));
  assert(/11 s long.*up to 10 s/.test(refused.msg) && !refused.draft && refused.n === 0, `a file over its budget is refused with a plain message (${refused.msg})`);
  await chooseFile(a, '[data-add="track"]', { name: 'notes.txt', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not a sound at all, whatever it says') });
  assert(await ok(a, () => /not a sound file/.test(document.querySelector('.sndMsg.bad')?.textContent ?? '')), 'and so is a file that is not a sound, whatever its name says');
  // A WAV effect that is too heavy but short is made smaller on the device (one channel, a lower sample rate).
  await chooseFile(a, '[data-add="effect"]', { name: 'thunder.wav', mimeType: 'audio/wav', buffer: wavFile(3, 44100, 90) });
  await a.waitForSelector('[data-draft="effect"]');
  const shrunk = await a.evaluate(() => ({ note: document.querySelector('[data-draft] .sndMsg')?.textContent ?? '', meta: document.querySelector('[data-draft] small').textContent }));
  assert(/made smaller: one channel at 22 kHz, 129 KB/.test(shrunk.note) && /WAV · 3\.0 s · 129 KB/.test(shrunk.meta), `a short WAV effect over 150 KB is re-encoded to fit (${shrunk.meta})`);
  await a.click('[data-draft] button:has-text("Cancel")');

  // Ambience from a file: named, tried on this device only, then Done uploads it and says how the server answered.
  await chooseFile(a, '[data-add="track"]', { name: 'harbour-night.wav', mimeType: 'audio/wav', buffer: wavFile(2) });
  await a.waitForSelector('[data-draft="ambience"]');
  await a.fill('#sndDraftName', 'Harbour');
  await a.click('[data-try]');
  assert(await ok(a, () => window.__ct.sound.playing === 'trial' && window.__ct.sound.recording === 'playing') && await b.evaluate(() => window.__ct.sounds.list().length === 0),
    'trying a recording plays it on this device only, before it is uploaded');
  await a.click('[data-done]');
  await a.waitForFunction(() => window.__ct.sounds.list().length === 1 && !document.querySelector('[data-draft]'));
  const added = await a.evaluate(() => { const [id, s] = window.__ct.sounds.list()[0]; return { id, s, ref: JSON.parse(s.scape.file), msg: document.querySelector('.sndPart .sndMsg').textContent, row: document.querySelector('.sndRow small').textContent, trial: window.__ct.sound.playing }; });
  assert(added.s.name === 'Harbour' && added.s.kind === 'ambience' && added.ref.m === 'audio/wav' && added.ref.n === 32072 && added.ref.s?.length === 1 && /localhost:\d+: took it/.test(added.msg) && /Ambience · 31 KB · WAV/.test(added.row) && added.trial !== 'trial',
    `Done uploads the recording and says how each server answered (${added.msg})`);
  const tid = `t:${added.id}`;
  await a.click(`[data-use="${added.id}"]`);
  // Everyone gets the choice at once; a device with sound off fetches nothing.
  assert(await ok(b, (tid) => window.__ct.store.get('at:amb') === tid && window.__ct.sounds.scapeNames()[tid] === 'Harbour', tid),
    'the GM picks it for the board, and every device knows it among the soundscapes by name');
  assert(await ok(a, (tid) => window.__ct.sound.playing === tid && window.__ct.sound.recording === 'playing', tid), 'it plays on the GM\'s device');
  await b.waitForTimeout(400);
  const quiet = await b.evaluate(async (h) => ({ playing: window.__ct.sound.playing, resolved: window.__ct.sounds.resolved, has: await window.__ct.blobs.has(h) }), added.ref.h);
  assert(quiet.playing === 'off' && quiet.resolved === 0 && !quiet.has, `a device with sound off does not fetch the recording ${JSON.stringify(quiet)}`);
  await soundSwitch(b);
  assert(await ok(b, (tid) => window.__ct.sound.playing === tid && window.__ct.sound.recording === 'playing' && window.__ct.sounds.resolved === 1, tid)
    && await b.evaluate((h) => window.__ct.blobs.source(h), added.ref.h) === 'server', 'switched on, the player\'s device fetches the GM\'s recording from the server and plays it');
  // A recording that plays once is streamed, not decoded; switching to it fades over, and the first one's URL is given back.
  await a.click(`.sndRow[data-snd="${added.id}"] .sndName`);
  await a.click('.sndRow.open button:has-text("Loops: on")');
  assert(await ok(b, (id) => window.__ct.sounds.get(id)?.scape.loop === false && window.__ct.sound.recording === 'playing' && window.__ct.sound.els.some((e) => e.wanted && e.el.src.startsWith('blob:')), added.id)
    && await b.evaluate(() => window.__ct.sounds.resolved === 2), 'set to play once, it is streamed through an audio element on the player\'s device');
  // Nothing plays in a hidden tab.
  await b.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert(await ok(b, () => window.__ct.sound.ctx.state === 'suspended' && window.__ct.sound.els.every((e) => e.el.paused) && window.__ct.sound.playing === 'off'), 'a hidden tab falls silent');
  await b.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  assert(await ok(b, (tid) => window.__ct.sound.playing === tid && window.__ct.sound.recording === 'playing', tid), 'and picks the soundscape up again when it is back');

  // An effect for the soundboard: the GM taps it during play, and the player hears it (a live message, not a store write).
  await chooseFile(a, '[data-add="effect"]', { name: 'gong.wav', mimeType: 'audio/wav', buffer: wavFile(0.3, 8000, 220) });
  await a.waitForSelector('[data-draft="effect"]');
  await a.click('[data-done]');
  await a.waitForFunction(() => window.__ct.sounds.board().length === 1);
  const gong = await a.evaluate(() => { const [id, s] = window.__ct.sounds.board()[0]; return { id, h: JSON.parse(s.fx.file).h }; });
  assert(await ok(b, (h) => window.__ct.blobs.has(h), gong.h), 'the player\'s device fetches the table\'s effects ahead of time (sound is on)');
  // Back to the table by the page's own Back button (the list, then the table), and to the Menu.
  await a.click('#prepPageBack');
  await a.waitForSelector('.prepRow[data-page="sound"]');
  await a.click('#prepPageBack');
  await a.waitForFunction(() => document.querySelector('#prepPages').hidden);
  await a.click('#app .dock [data-slot="table"]');
  await a.waitForSelector(`#app .drawer [data-sfx="${gong.id}"]`);
  assert(await a.evaluate(() => [...document.querySelectorAll('#app .drawer .chip')].some((x) => x.textContent.trim() === 'Harbour' && x.classList.contains('on'))),
    'the GM\'s Menu lists the recording among the soundscapes, lit as the one playing');
  await b.waitForTimeout(300 * SLOW);
  await b.evaluate(() => window.__ct.ui.drawer.close());
  const before = await b.evaluate(() => ({ heard: window.__ct.sound.effects, rows: window.__ct.store.entries.size, none: !document.querySelector('[data-sfx]') && !document.querySelector('#app .drawer [data-sfx]') }));
  await a.click(`#app .drawer [data-sfx="${gong.id}"]`);
  assert(before.none && await ok(b, (n) => window.__ct.sound.effects === n + 1, before.heard) && await b.evaluate((n) => window.__ct.store.entries.size === n, before.rows) && await a.evaluate(() => window.__ct.sound.effects >= 1),
    'a soundboard effect tapped by the GM is heard by the player; players have no soundboard of their own');
  // Re-voiced: the same effect now stands in for the ping, on every device, and leaves the soundboard.
  await a.evaluate((id) => { const { sounds } = window.__ct; sounds.save(id, { ...sounds.get(id), as: 'ping' }); }, gong.id);
  assert(await ok(b, (id) => window.__ct.sounds.bank().effects.ping?.file === window.__ct.sounds.get(id).fx.file && window.__ct.sounds.board().length === 0, gong.id)
    && await ok(a, () => window.__ct.ui.drawer.id === 'table' && !document.querySelector('#app .drawer [data-sfx]')), 'an effect can stand in for a built-in one (the ping) instead, and leaves the soundboard');

  // The mixer: a soundscape built from presets, saved by the GM, listed and played for the player.
  await prepare(a, 'Sound');
  await a.click('[data-mix="wind"]');
  await a.click('[data-mix="chimes"]');
  await a.fill('[data-layer="wind"] input[aria-label$="low to high"]', '0.2');
  await a.click('[data-listen]');
  assert(await ok(a, () => window.__ct.sound.playing === 'trial' && window.__ct.sound.recording === 'none'), 'the mix is heard live on the GM\'s device');
  await a.fill('#sndMixName', 'Moor');
  await a.click('[data-save]');
  await a.waitForFunction(() => window.__ct.sounds.list().some(([, s]) => s.name === 'Moor'));
  const moor = await a.evaluate(() => window.__ct.sounds.list().find(([, s]) => s.name === 'Moor')[0]);
  await shot(a, 'sound-page');
  // Picked this time from the table itself: the Menu has it by name.
  await a.evaluate(() => window.__ct.ui.prep.close());
  await a.click('#app .dock [data-slot="table"]');
  await a.click('#app .drawer .chip:text-is("Moor")');
  assert(await ok(b, (id) => window.__ct.sound.playing === `t:${id}` && window.__ct.sound.recording === 'none' && window.__ct.sound.knows(`t:${id}`)
    && window.__ct.sounds.scapeNames()[`t:${id}`] === 'Moor' && window.__ct.sound.els.every((e) => !e.wanted), moor)
    && await ok(a, () => [...document.querySelectorAll('#app .drawer .chip')].some((x) => x.textContent.trim() === 'Moor' && x.classList.contains('on'))),
    'a mixer soundscape saved by the GM is in the Menu by name, plays for the player when tapped there, and the recording before it is let go');
  // Rename and remove, in the page: no dialogs.
  await prepare(a, 'Sound');
  await a.click(`.sndRow[data-snd="${moor}"] .sndName`);
  await a.fill('.sndRow.open input[aria-label="Name"]', 'High moor');
  await a.press('.sndRow.open input[aria-label="Name"]', 'Enter');
  assert(await ok(b, (id) => window.__ct.sounds.scapeNames()[`t:${id}`] === 'High moor', moor), 'renaming a sound reaches everyone');
  await a.click(`[data-remove="${moor}"]`);
  await a.click(`[data-yes="${moor}"]`);
  assert(await ok(b, (id) => !window.__ct.sounds.get(id) && window.__ct.store.get('at:amb') === 'off' && window.__ct.sound.playing === 'off' && window.__ct.sounds.list().length === 2, moor),
    'removing a sound (confirmed in the page) takes it from the table, and the board falls silent by choice');
  await a.evaluate(() => window.__ct.ui.prep.close());
  await a.click('#app .dock [data-slot="table"]');
  assert(await ok(a, () => { const chips = [...document.querySelectorAll('#app .drawer .chip')].map((x) => x.textContent.trim()); return chips.includes('Harbour') && !chips.some((t) => /moor/i.test(t)); }),
    'and from the GM\'s Menu');
  await a.context().close();
  await b.context().close();
}

// ---- the GM's own pieces (src/packs.ts, src/standee.ts): a picture imported on one device is a piece on every device ----
{
  console.log('the GM\'s own pieces');
  const [a, b] = await pair('Ivy', 'Jon', 'packs-1234');
  const ha = await hands(a);
  await gm(a, b);
  for (const page of [a, b]) await lookDown(page);
  /** Take one picture through Prep → Import as the GM would: crop, cut the paper away, name it, say what it is. */
  const bring = async (name, as) => {
    await a.setInputFiles('#impFiles', TOKEN);
    await a.click('#impNext');
    await a.waitForSelector('.impCut');
    await a.click('.impCut', { position: { x: 4, y: 4 } });
    await a.click('#impNext');
    await a.fill('#impName', name);
    await a.click(`[data-as="${as}"]`);
    await a.click('#impDone');
    await a.waitForFunction((name) => [...document.querySelectorAll('.impDone li.ok b')].some((x) => x.textContent === name), name);
  };
  await prepare(a, 'Import');
  await a.waitForSelector('#impFiles', { state: 'attached' });
  await bring('Orc', 'figure');
  await bring('Idol', 'thing');
  const made = await a.evaluate(() => ({ said: document.querySelector('.impDone li.ok span').textContent, pack: window.__ct.packs.listPacks()[0], keys: [...window.__ct.store.keys('pk:')] }));
  const orc = made.pack.pieces.find((x) => x.entry.name === 'Orc'), idol = made.pack.pieces.find((x) => x.entry.name === 'Idol');
  assert(made.keys.length === 1 && made.keys[0] === `pk:${made.pack.ns}` && /^u-[0-9a-f]{10}$/.test(made.pack.ns) && orc?.group === 'minis' && idol?.group === 'props' && /Stored on 1 server/.test(made.said)
    && [orc, idol].every((x) => x.entry.kind === 'standee' && x.bytes <= 60 * 1024 + 28 && x.entry.ref.s?.length === 1), `the GM imports a picture as a figure and as a thing: one pack in the table, files on the server (${orc?.bytes} and ${idol?.bytes} bytes, ${orc?.entry.ref.m})`);

  // Straight from the import to the table: "Place it" closes Prep, and the new piece is in hand in Build.
  await a.click('.impDone li.ok:has(b:text-is("Idol")) .impPlace');
  await a.waitForFunction(() => document.querySelector('#prepPages').hidden);
  const inHand = await a.evaluate(() => { const { session, board } = window.__ct; return { mode: session.mode(), armed: session.armed(), brush: board.brush, name: session.inHand().name, slots: [...document.querySelectorAll('#app .dock .slot')].map((x) => x.dataset.slot).join() }; });
  assert(inHand.mode === 'build' && inHand.armed && inHand.brush === idol.id && inHand.name === 'Idol' && /^hand,/.test(inHand.slots), `“Place it on the table” closes Prep and puts the new piece in hand, in Build ${JSON.stringify(inHand)}`);
  const cells = () => a.evaluate((id) => [...window.__ct.store.keys('b:')].filter((k) => window.__ct.store.get(k)?.i === id), idol.id);
  await a.mouse.click(...(await ha.at(3.5, 1, 3.5)));
  assert(await ok(a, (id) => [...window.__ct.store.keys('b:')].some((k) => window.__ct.store.get(k)?.i === id), idol.id) && (await cells()).length === 1, 'and a tap on the table puts it down');
  const put = (await cells())[0];
  assert(await ok(b, ([k, id]) => window.__ct.store.get(k)?.i === id && window.__ct.board.props.get(k)?.children[0]?.geometry?.userData.standee, [put, idol.id])
    && await b.evaluate((h) => window.__ct.blobs.source(h), idol.entry.ref.h) === 'server', 'where the other player sees it, as the picture it is, fetched from the server');
  // The library has both, each under its name and with its own picture: the piece in hand opens it.
  await ha.slot('hand');
  await a.fill('#app .drawer input[type=search]', 'orc');
  assert(await ok(a, (key) => { const t = document.querySelector(`#app .drawer .tile[data-key="${key}"]`); return document.querySelectorAll('#app .drawer .tile').length < 6 && t?.title === 'Orc' && /url\(/.test(t.querySelector('i').getAttribute('style') ?? ''); }, `m_${orc.id}`),
    'the library finds the imported figure by name, with its picture');
  await a.fill('#app .drawer input[type=search]', '');
  assert(await ok(a, (keys) => keys.every((k) => /url\(/.test(document.querySelector(`#app .drawer .tile[data-key="${k}"] i`)?.getAttribute('style') ?? '')), [`m_${orc.id}`, `p_${idol.id}`]), 'and both imported pieces stand on its shelves');
  await a.click(`#app .drawer .tile[data-key="m_${orc.id}"]`);
  assert(await a.evaluate(() => { const { session, ui } = window.__ct; return ui.drawer.id === null && session.armed() && session.inHand().name === 'Orc'; }), 'a tap on its tile takes the figure in hand and puts the library away');
  await shot(a, 'pack-piece-in-hand');
  await a.evaluate((k) => { const { session, store } = window.__ct; session.disarm(); session.setMode('play'); store.set(k, null); }, put);
  await b.waitForFunction((k) => !window.__ct.store.get(k), put);

  // On the table: a figure and a thing. The other player has the pack as stand-ins until the pieces are drawn, then as pictures.
  await a.evaluate(([m, p]) => { const s = window.__ct.store; s.set('m:tok', { x: 1, y: 0, z: 6, k: m, c: '#3e63dd', n: 'Grok', r: 0, s: 1, hp: 5, mhp: 9 }); s.set('b:0,0,0', { i: p }); }, [orc.id, idol.id]);
  const drawn = ([m, p]) => {
    const { board, packs, registry } = window.__ct, card = (o) => o?.geometry?.userData.standee;
    const batch = board.scene.children.filter((o) => o.userData.standees && o.visible);
    return registry.known.mini(m) && registry.known.prop(p) && packs.pieceState(m) === 'ready' && packs.pieceState(p) === 'ready'
      && !!card(board.minis.get('tok')?.group.children[0].children[2]) && !!card(board.props.get('b:0,0,0')?.children[0]) && batch.length === 1 && batch[0].count === 2;
  };
  await b.waitForFunction(drawn, [orc.id, idol.id]);
  await a.waitForFunction(drawn, [orc.id, idol.id]);
  const seen = await b.evaluate(([m, ref]) => {
    const { board, blobs, catalog } = window.__ct, page = board.scene.children.find((o) => o.userData.standees), g = page.material.map.image.getContext('2d');
    const mini = board.minis.get('tok');
    return { via: blobs.source(ref.h), page: page.material.map.image.width, edge: g.getImageData(8, 8, 1, 1).data[3], mid: [...g.getImageData(128, 128, 1, 1).data], height: catalog.MINIS[m].height,
      label: mini.group.children[1].visible, base: mini.group.children[0].children[0].isMesh };
  }, [orc.id, orc.entry.ref]);
  assert(/^(server|cache)$/.test(seen.via) && seen.page === 1024 && seen.edge === 0 && seen.mid[3] === 255 && seen.mid[0] > 150 && seen.mid[2] < 90 && seen.height > 1 && seen.label && seen.base,
    `the other player sees them as themselves: the picture fetched through blobs, cut out, on a shared page, with a base and a name plate ${JSON.stringify(seen)}`);
  await b.waitForTimeout(400);
  await shot(b, 'standees');
  // A hidden figure, line of sight and the rest are the board's own, as for any mini: the GM hides it, the player loses it.
  await a.evaluate(() => { const s = window.__ct.store; s.set('m:tok', { ...s.get('m:tok'), h: true }); });
  await b.waitForFunction(() => window.__ct.board.minis.get('tok').group.visible === false && window.__ct.board.scene.children.find((o) => o.userData.standees).count === 1);
  assert(await a.evaluate(() => window.__ct.board.scene.children.find((o) => o.userData.standees).count === 2), 'a hidden standee leaves the player\'s table and stays (faded) on the GM\'s');
  await a.evaluate(() => { const s = window.__ct.store; s.set('m:tok', null); });

  // Draw calls: twenty tokens cost what one costs (one call for the page they share).
  const things = (n, id) => b.evaluate(([n, id]) => { const s = window.__ct.store; for (let i = 0; i < 20; i++) s.set(`b:${i % 5},0,${Math.floor(i / 5)}`, i < n ? { i: id } : null); }, [n, id]);
  const figures = (n, id) => b.evaluate(([n, id]) => { const s = window.__ct.store; for (let i = 0; i < 20; i++) s.set(`m:f${i}`, i < n ? { x: i % 5, y: 0, z: 6 + Math.floor(i / 5), k: id, c: '#3e63dd', n: '', r: 0, s: 1 } : null); }, [n, id]);
  const settled = (n) => b.waitForFunction((n) => { const m = window.__ct.board.scene.children.find((o) => o.userData.standees); return (m?.visible ? m.count : 0) === n; }, n);
  await a.evaluate(() => window.__ct.session.setGM(false)); // free play again: the player may build
  await b.waitForFunction(() => !document.body.classList.contains('player'));
  await b.evaluate(() => { window.__ct.board.adapt = () => {}; }); // the board steps its own quality down on a slow machine: not between two measurements (as in the models check below)
  let cost;
  for (let tries = 0; tries < 4; tries++) { // the board may change its own quality between two measurements on a busy machine: measure until it did not
    await things(1, idol.id); await settled(1); await b.waitForTimeout(300);
    const one = await calls(b);
    await things(20, idol.id); await settled(20); await b.waitForTimeout(300);
    const twenty = await calls(b);
    await things(1, idol.id); await settled(1); await b.waitForTimeout(300);
    cost = { one, twenty, again: await calls(b) };
    if (cost.one === cost.again) break;
  }
  await things(0, idol.id);
  await settled(0);
  // Figures keep the base and name plate every mini has; the card itself adds nothing per figure.
  await figures(1, orc.id); await settled(1); await b.waitForTimeout(300);
  const fig1 = await calls(b);
  await figures(20, orc.id); await settled(20); await b.waitForTimeout(300);
  const fig20 = await calls(b);
  await shot(b, 'standees-20');
  await figures(0, orc.id); await settled(0);
  await figures(1, 'marker'); await b.waitForTimeout(400);
  const core1 = await calls(b);
  await figures(20, 'marker'); await b.waitForTimeout(400);
  const core20 = await calls(b);
  await figures(0, 'marker');
  console.log(`      draw calls a frame — standee things: 1 → ${cost.one}, 20 → ${cost.twenty}; standee figures: 1 → ${fig1}, 20 → ${fig20}; built-in marker figures: 1 → ${core1}, 20 → ${core20}`);
  assert(cost.one === cost.again && cost.twenty === cost.one, `twenty standees cost the draw calls of one (${cost.one} a frame with 1, ${cost.twenty} with 20)`);
  assert(fig20 - fig1 <= core20 - core1, `and a standee figure costs no more than the simplest built-in one (${fig20 - fig1} for 19 more, against ${core20 - core1})`);

  // The table's export carries the pack (the manifest: the files stay where they are stored).
  await a.evaluate(([m, p]) => { const { session, store: s } = window.__ct; session.setGM(true); s.set('m:tok', { x: 1, y: 0, z: 6, k: m, c: '#3e63dd', n: 'Grok', r: 0, s: 1 }); s.set('b:0,0,0', { i: p }); }, [orc.id, idol.id]);
  await b.waitForFunction(drawn, [orc.id, idol.id]);
  const rows = await a.evaluate(async () => JSON.parse(await window.__ct.session.exportTable().text()).rows.filter((r) => r[0].startsWith('pk:')));
  assert(rows.length === 1 && Object.keys(rows[0][1].pieces.minis).length === 1, 'saving the table keeps its packs');
  // Removing the pack (Packs page, with its confirm step) leaves stand-ins on every device.
  await a.evaluate(() => window.__ct.ui.prep.open('import'));
  await a.click('#impPacks');
  await a.waitForSelector('.pkPiece i[style]');
  await shot(a, 'packs-page');
  await a.click('.pkDrop');
  assert(await a.evaluate(() => [...window.__ct.store.keys('pk:')].length === 1 && !!document.querySelector('.pkAsk[role="alertdialog"]')), 'removing a pack asks first, in the page');
  await a.click('.pkYes');
  const standIns = ([m, p]) => {
    const { board, packs, registry } = window.__ct, batch = board.scene.children.filter((o) => o.userData.standees && o.visible);
    return !registry.known.mini(m) && !registry.known.prop(p) && packs.pieceState(m) === null && board.props.get('b:0,0,0')?.userData.pending === true
      && board.minis.get('tok')?.group.children[0].children[2].material.transparent === true && batch.length === 0;
  };
  await b.waitForFunction(standIns, [orc.id, idol.id]);
  assert(await a.evaluate(standIns, [orc.id, idol.id]) && await a.evaluate(() => !document.querySelector('.pkPack')), 'with the pack removed its pieces are stand-ins again, for everyone');
  // And importing the saved table brings the pack back: the pictures are still where they were stored.
  await a.evaluate(() => window.__ct.ui.prep.close());
  // A saved table is the whole table: its look, a loose piece, its rules and a sound of its own come back with it.
  const whole = [...rows, ['at:sky', 'dusk'], ['at:theme', { v: 1, id: 'saved:look', name: 'Saved look' }], ['l:x1', { i: 'stone', p: [50, 0, 50], q: [0, 0, 0, 1000] }],
    ['set:system', JSON.parse(readFileSync('public/systems/three-hearts.json', 'utf8'))],
    ['snd:saved1', { v: 1, name: 'Saved drone', kind: 'ambience', scape: { name: 'Saved drone', drones: [{ wave: 'sine', freq: 60, gain: 0.1 }] } }]];
  await tableDrawer(a);
  await chooseFile(a, '#app .drawer button:has-text("Load a file")', { name: 'table.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ cottontale: 1, rows: whole })) });
  await b.waitForFunction(drawn, [orc.id, idol.id]);
  assert(await a.evaluate(drawn, [orc.id, idol.id]), 'loading the saved table (Table → Load a file) brings its packs back, pictures and all');
  assert(await ok(b, () => { const { store, session, sounds } = window.__ct; return store.get('at:sky') === 'dusk' && store.get('at:theme')?.id === 'saved:look' && !!store.get('l:x1') && session.system()?.id === 'three-hearts' && !!sounds.get('saved1'); }),
    'and its atmosphere, loose pieces, rules and sounds');
  await a.context().close();
  await b.context().close();
}

// ---- the GM's own 3D models (src/model.ts, src/ingest.ts): a .glb imported on one device is a piece on every device ----
{
  console.log('the GM\'s own 3D models');
  const [a, b] = await pair('Kit', 'Lou', 'models-1234');
  await gm(a, b);
  for (const page of [a, b]) await lookDown(page);
  await prepare(a, 'Import');
  await a.waitForSelector('#impModelFile', { state: 'attached' });
  // Refused before anything is unpacked: a file over 50 MB, and one that says it has a million triangles.
  await a.setInputFiles('#impModelFile', HUGE);
  await a.waitForSelector('.impDone li.bad');
  const tooBig = await a.evaluate(() => document.querySelector('.impDone li.bad span').textContent);
  await a.setInputFiles('#impModelFile', DENSE);
  await a.waitForSelector('#impFail');
  const tooDense = await a.evaluate(() => document.querySelector('#impFail').textContent);
  await a.click('#mdBack');
  await a.waitForFunction(() => document.querySelectorAll('.impDone li.bad').length === 2 && !!document.querySelector('#impModel'));
  assert(/too large \(51 MB; a model may be at most 50 MB\)/.test(tooBig) && /more than 300,000 triangles/.test(tooDense) && await a.evaluate(() => [...window.__ct.store.keys('pk:')].length === 0), `a model over the caps is refused with the reason, before it is unpacked (“${tooBig}” / “${tooDense}”)`);
  /** Take one model through Prep → Import as the GM would. */
  const bring = async (file, name, as, tweak = async () => {}) => {
    await a.setInputFiles('#impModelFile', file);
    await a.waitForSelector('#mdView');
    if (as !== 'figure') await a.click(`[data-as="${as}"]`);
    await tweak();
    await a.fill('#mdName', name);
    const said = await a.evaluate(() => ({ stats: document.querySelector('#mdStats').textContent, notes: document.querySelector('#mdNotes').textContent, size: document.querySelector('#mdSize').textContent }));
    await a.waitForTimeout(300);
    await shot(a, `model-${name}`);
    await a.click('#mdSave');
    await a.waitForFunction((name) => [...document.querySelectorAll('.impDone li.ok b')].some((x) => x.textContent === name), name);
    return said;
  };
  const statue = await bring(STATUE, 'Snowman', 'figure', async () => { await a.click('#mdTurn'); await a.click('#mdMore'); });
  const box = await bring(CRATE, 'Crate', 'thing');
  const made = await a.evaluate(() => ({ said: [...document.querySelectorAll('.impDone li.ok span')].map((x) => x.textContent), pack: window.__ct.packs.listPacks()[0] }));
  const man = made.pack.pieces.find((x) => x.entry.name === 'Snowman'), crate = made.pack.pieces.find((x) => x.entry.name === 'Crate');
  const [, trisIn, trisOut] = /([\d,]+) → ([\d,]+) triangles/.exec(statue.stats).map((s) => +s.replace(/,/g, ''));
  console.log(`      ${statue.stats} · ${statue.size} · ${box.stats}`);
  assert(trisIn > 39_000 && trisOut <= 15_000 && trisOut > 8_000 && /animations/.test(statue.notes) && man?.group === 'minis' && man.entry.kind === 'model' && man.entry.tris === trisOut && man.entry.yaw === 1 && man.entry.h === 1 && !man.entry.tex
    && man.entry.ref.m === 'model/gltf-binary' && man.bytes < 200_000 && /^image\//.test(man.entry.pic?.m ?? ''), `the GM imports a 40,000-triangle model as a figure: simplified on the device, turned and sized by touch, and it says what was left out (${statue.stats}; ${JSON.stringify(man?.entry)})`);
  assert(crate?.group === 'props' && crate.entry.tex === true && crate.entry.tris === 14 && crate.entry.cells === 1 && made.said.every((t) => /Stored on 1 server/.test(t) && /triangles/.test(t)), `and one with a picture as a thing: its texture on one atlas, stored on the server (${made.said[0].slice(0, 60)})`);
  // On the table: the other player has the pack as stand-ins until the pieces are drawn, then as the real models, fetched through blobs.
  await a.evaluate(([m, p]) => { const s = window.__ct.store; s.set('m:man', { x: 1, y: 0, z: 6, k: m, c: '#3e63dd', n: 'Frosty', r: 0, s: 1 }); s.set('b:3,0,6', { i: p }); }, [man.id, crate.id]);
  const drawn = ([m, p]) => {
    const { board, packs } = window.__ct, fig = board.minis.get('man')?.group.children[0].children[2], thing = board.props.get('b:3,0,6')?.children[0];
    return packs.pieceState(m) === 'ready' && packs.pieceState(p) === 'ready' && !!fig?.geometry.userData.model && !!thing?.geometry.userData.model;
  };
  await b.waitForFunction(drawn, [man.id, crate.id]);
  await a.waitForFunction(drawn, [man.id, crate.id]);
  const seen = await b.evaluate(([m, p, ref]) => {
    const { board, blobs, catalog } = window.__ct, fig = board.minis.get('man').group.children[0].children[2], thing = board.props.get('b:3,0,6').children[0];
    const box = fig.geometry.boundingBox, size = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z];
    return { via: blobs.source(ref.h), tris: fig.geometry.index.count / 3, said: fig.geometry.userData.model.tris, size: size.map((v) => +v.toFixed(2)), base: +box.min.y.toFixed(2), height: +catalog.MINIS[m].height.toFixed(2),
      shadow: fig.castShadow, plain: !fig.material.map && fig.material.vertexColors, map: thing.material.map?.image?.width, crate: thing.geometry.index.count / 3, own: thing.material !== fig.material, icon: catalog.PROPS[p].name };
  }, [man.id, crate.id, man.entry.ref]);
  assert(seen.via === 'server' && seen.tris === trisOut && seen.tris <= 15_000 && seen.size[1] <= 1.01 && Math.max(seen.size[0], seen.size[2]) <= 0.97 && seen.base === 0.08 && seen.height > 0.5 && seen.shadow && seen.plain && seen.map >= 64 && seen.map <= 1024 && seen.crate === 14,
    `the other player sees the real models, fetched through blobs, inside the budget: on the ground, to scale, casting shadows; the textured one with its own material ${JSON.stringify(seen)}`);
  await b.waitForTimeout(500);
  await shot(b, 'models');
  // The library shows the picture taken at save, without loading the model.
  const thumb = await b.evaluate((id) => new Promise((done) => { const { packs } = window.__ct; const look = () => (packs.packThumb(id) ? done(packs.packThumb(id)) : setTimeout(look, 100)); look(); }), man.id);
  assert(/url\(blob:/.test(thumb), 'the library has its picture, taken once when it was saved');
  // Hidden, selected and turned like any figure.
  await a.evaluate(() => { const s = window.__ct.store; s.set('m:man', { ...s.get('m:man'), h: true }); });
  await b.waitForFunction(() => window.__ct.board.minis.get('man').group.visible === false);
  assert(await a.evaluate(() => { const f = window.__ct.board.minis.get('man').group.children[0].children[2]; return f.material.transparent && f.material.opacity < 0.5 && !f.castShadow; }), 'a hidden model leaves the player\'s table and is a ghost on the GM\'s');
  await a.evaluate(() => { const { session, store: s } = window.__ct; s.set('m:man', null); s.set('b:3,0,6', null); session.setGM(false); });
  await b.waitForFunction(() => !document.body.classList.contains('player'));
  // Free play again, so the other player may build: their library has both models, each with the picture taken at save.
  await b.evaluate(() => window.__ct.session.setMode('build'));
  await b.click('#app .dock [data-slot="place"]');
  await b.fill('#app .drawer input[type=search]', 'snowman');
  assert(await ok(b, (key) => { const t = document.querySelector(`#app .drawer .tile[data-key="${key}"]`); return document.querySelectorAll('#app .drawer .tile').length < 6 && t?.title === 'Snowman' && /url\(blob:/.test(t.querySelector('i').getAttribute('style') ?? ''); }, `m_${man.id}`),
    'the other player\'s library finds the model by name, with that picture');
  await b.fill('#app .drawer input[type=search]', 'crate');
  assert(await ok(b, (key) => /url\(blob:/.test(document.querySelector(`#app .drawer .tile[data-key="${key}"] i`)?.getAttribute('style') ?? ''), `p_${crate.id}`), 'and the thing with its own');
  await shot(b, 'models-in-library');
  await b.evaluate(() => { const { session, ui } = window.__ct; ui.drawer.close(); session.disarm(); session.setMode('play'); });

  // Draw calls: a copy of a model costs what a copy of a built-in piece costs.
  const figures = (n, id) => b.evaluate(([n, id]) => { const s = window.__ct.store; for (let i = 0; i < 10; i++) s.set(`m:f${i}`, i < n ? { x: i % 5, y: 0, z: 6 + Math.floor(i / 5), k: id, c: '#3e63dd', n: '', r: 0, s: 1 } : null); }, [n, id]);
  const things = (n, id) => b.evaluate(([n, id]) => { const s = window.__ct.store; for (let i = 0; i < 10; i++) s.set(`b:${i % 5},0,${Math.floor(i / 5)}`, i < n ? { i: id } : null); }, [n, id]);
  const cost = {};
  await b.evaluate(() => { window.__ct.board.adapt = () => {}; }); // the board steps its own quality down on a slow machine: not between two measurements
  for (const [what, put, id] of [['model figures', figures, man.id], ['built-in knights', figures, 'knight'], ['model things', things, crate.id], ['built-in barrels', things, 'barrel']]) {
    await put(1, id);
    // (A built-in piece's own model comes with its kit pack: measure once it stands there.)
    await b.waitForFunction(() => { const { board } = window.__ct, n = (o) => { let k = 0; o.traverse((x) => { if (x.isMesh && x.material.visible !== false) k++; }); return k; }; return [...board.minis.values()].every((m) => n(m.group) === 2) && [...board.props.values()].every((g) => !g.userData.pending && n(g) >= 1); });
    await b.waitForTimeout(500);
    const one = await calls(b);
    await put(10, id); await b.waitForTimeout(500);
    cost[what] = [one, await calls(b)];
    if (what === 'model figures') await shot(b, 'models-10');
    await put(0, id); await b.waitForTimeout(200);
  }
  const grew = (k) => cost[k][1] - cost[k][0];
  console.log(`      draw calls a frame, 1 → 10 copies — ${Object.entries(cost).map(([k, v]) => `${k}: ${v[0]} → ${v[1]}`).join('; ')}`);
  assert(grew('model figures') <= grew('built-in knights') && grew('model things') <= grew('built-in barrels'), `ten copies of a model cost no more draw calls than ten of a built-in piece (${grew('model figures')} against ${grew('built-in knights')} for figures, ${grew('model things')} against ${grew('built-in barrels')} for things)`);
  // Many copies: the Packs page says when the board's models pass what a phone draws happily.
  await a.evaluate(([id]) => { const { session, store: s } = window.__ct; session.setGM(true); for (let i = 0; i < 12; i++) s.set(`m:h${i}`, { x: i, y: 0, z: 9, k: id, c: '#3e63dd', n: '', r: 0, s: 1 }); s.set('m:man', { x: 1, y: 0, z: 6, k: id, c: '#3e63dd', n: 'Frosty', r: 0, s: 1 }); }, [man.id]);
  await a.click('#impPacks');
  await a.waitForSelector('#pkHeavy');
  await a.waitForSelector('.pkPiece i[style]');
  await shot(a, 'models-packs');
  assert(/triangles/.test(await a.evaluate(() => document.querySelector('#pkHeavy').textContent)), 'the Packs page warns when the models on the board pass 150,000 triangles');
  // Removing the pack leaves stand-ins on every device.
  await a.click('.pkDrop');
  await a.click('.pkYes');
  const standIn = (m) => { const { board, packs, registry } = window.__ct; return !registry.known.mini(m) && packs.pieceState(m) === null && board.minis.get('man')?.group.children[0].children[2].material.transparent === true && !board.minis.get('man').group.children[0].children[2].geometry.userData.model; };
  await b.waitForFunction(standIn, man.id);
  assert(await a.evaluate(standIn, man.id), 'with the pack removed its models are stand-ins again, for everyone');
  await a.context().close();
  await b.context().close();
}

// ---- the GM's own world (src/panorama.ts, src/skies.ts, ui/skyPage.ts): a photo made into a panorama on one device stands round the table on every device ----
{
  console.log('the GM\'s own world');
  const [a, b] = await pair('Mia', 'Ned', 'skies-1234');
  await gm(a, b);
  await a.waitForFunction(() => window.__ct.session.skies.presets.length > 0);
  // Menu → This scene → the last card of the strip: the make-your-own page, the table showing through it.
  await tableDrawer(a);
  await a.click('#app .drawer .pano[data-pano="make"]');
  await a.waitForSelector('#sky input[type=file]', { state: 'attached' });
  // A 360° photo (twice as wide as high) is taken as it is: no dials for wrapping one round.
  await a.setInputFiles('#sky input[type=file]', { name: 'red_desert.webp', mimeType: 'image/webp', buffer: readFileSync('public/skies/goegap-1k.webp') });
  await a.waitForSelector('#sky [data-dial="turn"]');
  const dial = (key, v) => a.evaluate(([key, v]) => { const i = document.querySelector(`#sky [data-dial="${key}"]`); i.value = String(v); i.dispatchEvent(new Event('input', { bubbles: true })); }, [key, v]);
  await dial('turn', 90);
  const draft = await a.evaluate(() => ({ dials: [...document.querySelectorAll('#sky [data-dial]')].map((d) => d.dataset.dial).join(), name: document.querySelector('#sky .skyName').value, see: document.getElementById('prepPages').hasAttribute('data-see'), world: window.__ct.board.world }));
  assert(draft.see && draft.name === 'red desert' && !/horizon|cover/.test(draft.dials) && /turn,height,exposure/.test(draft.dials) && draft.world?.turn === 90 && draft.world.light === 'day' && !!draft.world.sun,
    `a 360° photo becomes a draft on the table at once, measured (its light, its sun), turned as the dial says (${draft.dials})`);
  assert(await b.evaluate(() => window.__ct.board.world?.id === 'lilienstein'), 'the draft shows on this device only: the others keep the table\'s world');
  await a.fill('#sky .skyName', 'Red desert');
  await a.click('#sky button:has-text("Keep it")');
  await a.waitForFunction(() => document.getElementById('prepPages').hidden, null, { timeout: 30000 * SLOW });
  const kept = await a.evaluate(() => { const s = window.__ct.store, k = [...s.keys('pano:')]; return { k, e: s.get(k[0]), world: s.get('at:world') }; });
  assert(kept.k.length === 1 && kept.e.name === 'Red desert' && kept.e.turn === 90 && kept.world === kept.e.id && kept.e.ref?.s?.length === 1 && kept.e.thumbRef && kept.e.tileRef && kept.e.ref.n <= 1.5 * 1024 * 1024,
    `keeping it puts its picture, thumbnail and ground on the server and the panorama on this board (${kept.e?.id}, ${kept.e?.ref?.n} bytes)`);
  assert(await ok(b, (id) => { const { board } = window.__ct, u = board.worldView.mesh.material.uniforms; return board.world?.id === id && board.world.turn === 90 && u.uLoaded.value === 1 && u.uTiled.value === 1; }, kept.e.id, 30000),
    'and the other device stands in it too: its picture fetched, its ground under the table');
  // Prep → Around the table: the table's own are listed; Change sets them again without the picture; the bin lets one go.
  await prepare(a, 'Around the table');
  await a.click('#prepBody .line button:has-text("Change")');
  await a.waitForSelector('#sky [data-dial="exposure"]');
  await dial('exposure', 1.5);
  await a.click('#sky button:has-text("Save changes")');
  assert(await ok(b, () => window.__ct.board.world?.exposure === 1.5), 'changing one of the table\'s own reaches everyone, with no new file');
  await a.waitForFunction(() => document.getElementById('prepBody').dataset.page === 'skies'); // Save goes back to the list it came from
  await a.click('#prepBody .line button[title^="Remove"]');
  assert(await ok(b, () => window.__ct.board.world === null && [...window.__ct.store.keys('pano:')].length === 0), 'removing the one showing leaves the bare table, on every device');
  await shot(a, 'world');
  await a.context().close(); await b.context().close();
}

// ---- the library: every piece there is stands on the table, and has a tile in the library ----
{
  console.log('the library');
  const sheet = await join('Zed', 'library-1234', { viewport: { width: 1600, height: 1000 } });
  const lib = await sheet.evaluate(() => {
    const { store, board, catalog } = window.__ct;
    const pieces = [...Object.keys(catalog.BLOCKS), ...Object.keys(catalog.PROPS)];
    pieces.forEach((id, i) => store.set(`b:${(i % 14) * 2 - 14},0,${Math.floor(i / 14) * 2 - 12}`, { i: id }));
    const minis = Object.keys(catalog.MINIS);
    minis.forEach((k, i) => store.set(`m:lib${i}`, { x: (i % 14) * 2 - 14, y: 0, z: Math.floor(i / 14) * 2 + 2, k, c: '#3e63dd', n: '', r: 0, s: 1 }));
    board.camera.position.set(-1, 17, 17);
    board.controls.target.set(-1, 0, -1);
    return { pieces: pieces.length, minis: minis.length };
  });
  await sheet.waitForTimeout(700 * SLOW);
  await shot(sheet, 'library');
  const shown = await sheet.evaluate(() => ({ props: window.__ct.board.props.size, minis: [...window.__ct.board.minis.values()].filter((m) => m.group.visible).length }));
  assert(shown.minis === lib.minis && shown.props > 45 && lib.pieces > 75, `the whole library renders on the table: ${lib.pieces} blocks and props, ${lib.minis} minis`);
  // The same pieces in the library: one tile each, under its name, with a picture (or, for a few, a cube of its colour or its sign).
  await sheet.evaluate(() => window.__ct.session.setMode('build'));
  await sheet.click('#app .dock [data-slot="place"]');
  await sheet.waitForSelector('#app .drawer .tile');
  const tiles = await sheet.evaluate(() => {
    const { catalog } = window.__ct;
    const want = [...Object.keys(catalog.BLOCKS).map((id) => [`b_${id}`, catalog.BLOCKS[id].name]), ...Object.keys(catalog.PROPS).map((id) => [`p_${id}`, catalog.PROPS[id].name]), ...Object.keys(catalog.MINIS).map((id) => [`m_${id}`, catalog.MINIS[id].name])];
    const have = new Map([...document.querySelectorAll('#app .drawer .tile')].map((t) => [t.dataset.key, t]));
    const missing = [], misnamed = [], blank = [];
    let pictured = 0;
    for (const [key, name] of want) {
      const t = have.get(key);
      if (!t) { missing.push(key); continue; }
      if (t.title !== name || t.querySelector('span').textContent !== name) misnamed.push(key);
      const i = t.querySelector('i');
      if (/url\(/.test(i?.getAttribute('style') ?? '')) pictured++;
      else if (!i || !(i.querySelector('svg') || i.textContent.trim())) blank.push(key);
    }
    return { want: want.length, missing, misnamed, blank, pictured, plain: want.map(([k]) => k).filter((k) => have.get(k) && !/url\(/.test(have.get(k).querySelector('i')?.getAttribute('style') ?? '')), strangers: [...have.keys()].filter((k) => !k.startsWith('t_') && !want.some(([w]) => w === k)) }; // (t_…: rooms, scatters and the copied area, made rather than catalogued)
  });
  console.log(`      ${tiles.want} pieces, ${tiles.pictured} with a picture from the sheet; drawn as a cube or a sign instead: ${tiles.plain.join(' ')}${tiles.missing.length ? `; without a tile: ${tiles.missing.join(' ')}` : ''}`);
  assert(tiles.missing.length === 0 && tiles.misnamed.length === 0 && tiles.strangers.length === 0, `the library has a tile for every piece of the catalog, under its name (${tiles.want}; missing ${tiles.missing.join(' ') || 'none'}; misnamed ${tiles.misnamed.join(' ') || 'none'})`);
  // (By design a plain block is a cube of its colour and the three plain markers are their sign: src/ui/face.ts.)
  const signs = tiles.plain.filter((k) => k[0] === 'm');
  assert(tiles.blank.length === 0 && tiles.plain.every((k) => k[0] !== 'p') && signs.join() === 'm_marker,m_flag,m_cross',
    `and every tile shows its piece: ${tiles.pictured} of ${tiles.want} by a picture (every thing, every modelled figure), the plain blocks as a cube of their colour, none blank (${tiles.blank.join(' ') || 'none'})`);
  // The search reaches all of it, and a tap takes the piece in hand.
  await sheet.fill('#app .drawer input[type=search]', 'barrel');
  await sheet.click('#app .drawer .tile[data-key="p_barrel"]');
  assert(await sheet.evaluate(() => { const { session, board, ui } = window.__ct; return ui.drawer.id === null && session.armed() && board.brush === 'barrel'; }), 'searching it and tapping a tile takes that piece in hand');
  await sheet.context().close();
}

await finish();
