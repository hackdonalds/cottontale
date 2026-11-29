// Shared by the end-to-end scripts (scripts/e2e*.mjs): the local servers (the built site, a relay,
// a Blossom file server), the browser, how a page sits down at a table through the lobby, touch
// by the Chrome DevTools protocol, and the files the checks import (made here: nothing is fetched).
//   npm run build && node scripts/<script>.mjs
// E2E_PORT moves the servers (site, relay = +1, blossom = +2) so runs can share a machine;
// E2E_SLOW=3 gives every wait three times as long; E2E_KEEP=1 carries on past a failed check;
// E2E_SHOTS=<folder> keeps a picture of each state that asks for one.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';

const require = createRequire(import.meta.url);
let pw, channel;
try { pw = require('playwright'); } catch { pw = require('playwright-core'); channel = 'chrome'; }
export const { chromium, devices } = pw;
export const SLOW = +(process.env.E2E_SLOW ?? 1);
export const SHOTS = process.env.E2E_SHOTS;
export const PHONE = { portrait: { width: 360, height: 640 }, landscape: { width: 640, height: 360 } };

/**
 * The browser, with software WebGL. A page's real window can be smaller than the screen it emulates (the first one
 * is 500×640, less than a phone held upright once the frame is taken off), and a touch below its edge goes nowhere:
 * a swipe there scrolls nothing. So every page gets a window with room for any screen the checks emulate.
 */
export async function launch() {
  const browser = await chromium.launch({ channel, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts) => {
    const ctx = await newContext(opts), newPage = ctx.newPage.bind(ctx);
    ctx.newPage = async () => {
      const page = await newPage(), cdp = await ctx.newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1400, height: 1000 } });
      await cdp.detach();
      return page;
    };
    return ctx;
  };
  return browser;
}

/**
 * Start the servers and a browser. `port` is this script's default (each script has its own, so
 * two can run at once from different checkouts); `blossom: true` also starts the picky file server.
 */
export async function start({ port, blossom = false, blossomEnv = { MAX_SIZE: '200000' } }) {
  const PORT = Number(process.env.E2E_PORT ?? port), RELAY = PORT + 1, BLOSSOM = PORT + 2;
  const procs = [
    spawn('node', ['scripts/relay.mjs'], { env: { ...process.env, PORT: String(RELAY) }, stdio: 'ignore' }),
    spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' }), // not npx: killing npx leaves vite running
    ...(blossom ? [spawn('node', ['scripts/blossom.mjs'], { env: { ...process.env, PORT: String(BLOSSOM), ...blossomEnv }, stdio: 'ignore' })] : []),
  ];
  let failed = 0;
  const done = (code) => { procs.forEach((p) => p.kill()); process.exit(code); };
  const assert = (ok, what) => { console.log(ok ? '  ok  ' : ' FAIL ', what); if (!ok) { failed++; if (!process.env.E2E_KEEP) done(1); } };
  process.on('uncaughtException', (e) => { console.error(e); done(1); });
  // Wait for the site to answer rather than a fixed time: a busy machine starts it slowly.
  for (let i = 0; i < 240; i++) {
    if (await fetch(`http://localhost:${PORT}/`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await new Promise((r) => setTimeout(r, 1000));
  const browser = await launch();
  /** The link to a table. `query` is for `display=1` and the like. */
  const url = (room, query = '') => `http://localhost:${PORT}/${query ? `?${query}` : ''}#room=${room}&relays=ws://localhost:${RELAY}`;
  /**
   * Open the invite link and sit down. `ctx` is the browser context's options (a desktop window
   * unless told otherwise; `phone('portrait')` gives a phone). With nobody else at the table and
   * no GM, everyone has full powers, as at any table without one.
   */
  async function join(name, room, ctx = { viewport: { width: 1280, height: 800 } }) {
    const page = await (await browser.newContext(ctx)).newPage();
    page.setDefaultTimeout(30000 * SLOW);
    page.on('pageerror', (e) => { console.log('pageerror', name, e.stack ?? e.message); done(1); });
    await page.goto(url(room));
    await page.fill('#name', name);
    await page.click('#join');
    await page.waitForSelector('#app .dock .slot');
    return page;
  }
  /** Say how it went and stop everything. Call it last. */
  const finish = async () => { await browser.close(); console.log(failed ? `${failed} failed` : 'all good'); done(failed ? 1 : 0); };
  return { PORT, RELAY, BLOSSOM, browser, url, join, assert, done, finish };
}

/** A phone's browser context: touch, a phone's user agent, and the smallest screen the layout must hold on. */
export const phone = (orientation = 'portrait') => ({ ...devices['iPhone 13'], viewport: PHONE[orientation] });

export const count = (page, prefix) => page.evaluate((p) => [...window.__ct.store.keys(p)].length, prefix);
export const get = (page, key) => page.evaluate((k) => window.__ct.store.get(k), key);

/** Fingers and the dock, for one page. */
export async function hands(p) {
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
  /** The dock's slots, by id, and a tap on one. */
  const slots = () => p.evaluate(() => [...document.querySelectorAll('#app .dock .slot')].map((b) => b.dataset.slot).join());
  const slot = async (id) => { await p.click(`#app .dock [data-slot="${id}"]`); await settle(); };
  /** Where a point of the table is on screen. */
  const at = (x, y, z) => p.evaluate(([x, y, z]) => {
    const { board } = window.__ct, c = document.querySelector('#c');
    const s = board.ground.position.clone().set(x, y, z).project(board.camera);
    return [((s.x + 1) / 2) * c.clientWidth, ((1 - s.y) / 2) * c.clientHeight];
  }, [x, y, z]);
  /** Bring a mini into view and find a point on it that a finger would hit (figures are modelled pieces that arrive a moment after the table). */
  const miniPt = async (id) => {
    await p.evaluate((id) => window.__ct.board.focusMini(id), id);
    await settle(900);
    const handle = await p.waitForFunction((id) => {
      const { board, store } = window.__ct, c = document.querySelector('#c'), v = store.get(`m:${id}`);
      if (!v) return null;
      const s = board.ground.position.clone().set(v.x + 0.5, v.y + 0.3, v.z + 0.5).project(board.camera);
      const cx = ((s.x + 1) / 2) * c.clientWidth, cy = ((1 - s.y) / 2) * c.clientHeight;
      for (const dy of [0, -10, 10, -20, 20, -30]) for (const dx of [0, -10, 10, -20, 20]) {
        const pt = [cx + dx, cy + dy];
        if (pt[0] < 10 || pt[0] > innerWidth - 10 || pt[1] < 10 || pt[1] > innerHeight - 10) continue;
        board.aim({ clientX: pt[0], clientY: pt[1] });
        if (board.pickMini() === id) return pt;
      }
      return null;
    }, id);
    return handle.jsonValue();
  };
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
  return { cdp, touch, settle, tapAt, dragTo, slots, slot, at, miniPt, shot };
}

// ---- files the checks import, made here ----


/** A short WAV file (16-bit mono), made here: a tone that fades out. */
export function wavFile(seconds, rate = 8000, hz = 330) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 9000 * (1 - i / n)), 44 + i * 2);
  return b;
}
/** Choose a file as a finger would: tap the button, and answer the phone's file picker. */
export async function chooseFile(page, button, file, tap = false) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap ? page.tap(button) : page.click(button)]);
  await chooser.setFiles(file);
}
// A picture to import: a PNG made here (white paper, a red disc with a blue eye), so nothing is fetched or shipped.
export function png(w, h, at) {
  const { deflateSync } = require('node:zlib');
  const row = w * 4 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * row + 1 + x * 4);
  const crc = (buf) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export const TOKEN = { name: 'IMG_0042.png', mimeType: 'image/png', buffer: png(320, 320, (x, y) => (Math.hypot(x - 160, y - 160) < 110 ? (Math.hypot(x - 190, y - 130) < 18 ? [30, 60, 200, 255] : [200, 40, 40, 255]) : [255, 255, 255, 255])) };
// Models to import (src/model.ts): made here too, as plain glTF binary.
/** A .glb made here: one mesh, material and node for each part ({ pos, idx, rgb?, uv?, image?, at? }). */
export function glb(parts, images = [], more = () => {}) {
  const chunks = [], bufferViews = [], accessors = [];
  let at = 0;
  const view = (bytes) => { bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length }); chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)); at += (bytes.length + 3) & ~3; return bufferViews.length - 1; };
  const acc = (a, type, n) => { accessors.push({ bufferView: view(Buffer.from(a.buffer)), componentType: a instanceof Float32Array ? 5126 : 5125, count: a.length / n, type }); return accessors.length - 1; };
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: parts.map((_, i) => i) }], nodes: [], meshes: [], materials: [], accessors, bufferViews };
  parts.forEach((p, i) => {
    const attributes = { POSITION: acc(Float32Array.from(p.pos), 'VEC3', 3) };
    if (p.uv) attributes.TEXCOORD_0 = acc(Float32Array.from(p.uv), 'VEC2', 2);
    json.meshes.push({ primitives: [{ attributes, indices: acc(Uint32Array.from(p.idx), 'SCALAR', 1), material: i }] });
    json.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...(p.rgb ?? [1, 1, 1]), 1], ...(p.image !== undefined ? { baseColorTexture: { index: p.image } } : {}) } });
    json.nodes.push({ mesh: i, ...(p.at ? { translation: p.at } : {}) });
  });
  if (images.length) { json.images = images.map((b) => ({ bufferView: view(b), mimeType: 'image/png' })); json.textures = images.map((_, i) => ({ source: i })); }
  json.buffers = [{ byteLength: at }];
  more(json);
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(chunks), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + bin.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, bin]);
}
export function boxPart(w, h, d) {
  const pos = [], idx = [];
  for (let i = 0; i < 8; i++) pos.push(i & 1 ? w : 0, i & 2 ? h : 0, i & 4 ? d : 0);
  for (const [a, b, c, e] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) idx.push(a, b, c, a, c, e);
  return { pos, idx };
}
export function ballPart(seg, r = 1) {
  const pos = [], idx = [], uv = [], rows = seg / 2;
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= seg; x++) { const a = (x / seg) * Math.PI * 2, b = (y / rows) * Math.PI; pos.push(Math.cos(a) * Math.sin(b) * r, Math.cos(b) * r, Math.sin(a) * Math.sin(b) * r); uv.push(x / seg, y / rows); }
  for (let y = 0; y < rows; y++) for (let x = 0; x < seg; x++) { const i = y * (seg + 1) + x; idx.push(i, i + 1, i + seg + 1, i + 1, i + seg + 2, i + seg + 1); }
  return { pos, idx, uv };
}
// A snowman of 40,000 triangles with a red hat and a blue box beside it; a crate with a picture on it; and two that must be refused.
export const STATUE = { name: 'snow_man.glb', mimeType: 'model/gltf-binary', buffer: glb([{ ...ballPart(180, 0.5), rgb: [0.9, 0.9, 0.95], at: [0, 0.5, 0] }, { ...ballPart(90, 0.32), rgb: [0.9, 0.9, 0.95], at: [0, 1.2, 0] }, { ...boxPart(0.4, 0.3, 0.4), rgb: [0.8, 0.1, 0.1], at: [-0.2, 1.45, -0.2] }, { ...boxPart(0.3, 0.3, 0.3), rgb: [0.1, 0.2, 0.8], at: [0.6, 0, 0] }], [], (j) => { j.animations = [{ channels: [], samplers: [] }]; }) };
export const crate = boxPart(1, 1, 1);
export const CRATE = { name: 'crate.glb', mimeType: 'model/gltf-binary', buffer: glb([{ pos: [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], idx: [0, 1, 2, 0, 2, 3], uv: [0, 1, 1, 1, 1, 0, 0, 0], image: 0 }, { ...crate, rgb: [0.6, 0.4, 0.2] }], [png(64, 64, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [220, 40, 40, 255] : [250, 220, 60, 255])]) };
/** Over the 50 MB a model may be: on disk, since a browser is handed files that large by path, not as bytes. */
export const HUGE = (() => { const dir = joinPath(tmpdir(), 'cottontale-e2e'); mkdirSync(dir, { recursive: true }); const f = joinPath(dir, 'city.glb'); const n = 51 * 1024 * 1024; if ((() => { try { return statSync(f).size !== n; } catch { return true; } })()) writeFileSync(f, Buffer.alloc(n)); return f; })();
export const DENSE = { name: 'scan.glb', mimeType: 'model/gltf-binary', buffer: glb([boxPart(1, 1, 1)], [], (j) => { j.accessors[1].count = 3_000_000; }) };

/** The alpha of the picture being cut out, at its corner and in its middle. */
export const cutAlpha = (page) => page.evaluate(() => { const c = document.querySelector('.impCut'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return { corner: d[3 + (2 * c.width + 2) * 4], mid: d[3 + ((c.height >> 1) * c.width + (c.width >> 1)) * 4], w: c.width }; });
/**
 * A figure that moves (src/moves.ts, src/rigIngest.ts): a box 0.5 × 1.6 × 0.5 on two bones (hips,
 * chest) under an "Armature" scaled 2, with the clips a downloaded character comes with.
 */
export function walkerGlb() {
  const chunks = [], bufferViews = [], accessors = [];
  let at = 0;
  const acc = (a, type, extra = {}) => {
    const bytes = Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length }); chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)); at += (bytes.length + 3) & ~3;
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    accessors.push({ bufferView: bufferViews.length - 1, componentType: a instanceof Float32Array ? 5126 : a instanceof Uint8Array ? 5121 : 5125, count: a.length / n, type, ...extra });
    return accessors.length - 1;
  };
  const b = boxPart(0.25, 0.8, 0.25), joints = new Uint8Array(32), weights = new Float32Array(32);
  for (let i = 0; i < 8; i++) { joints[i * 4] = b.pos[i * 3 + 1] > 0.4 ? 1 : 0; weights[i * 4] = 1; }
  // (the armature is scaled 2: each joint's inverse bind undoes that, and the chest's height on the hips)
  const ibm = Float32Array.from([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0, -0.4, 0, 1]);
  const q = (a) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
  const clip = (name, dur, angles, forward = 0) => {
    const n = angles.length, t = Float32Array.from(angles.map((_, i) => (i / (n - 1)) * dur));
    const samplers = [{ input: acc(t, 'SCALAR', { min: [0], max: [dur] }), output: acc(Float32Array.from(angles.flatMap(q)), 'VEC4') }], channels = [{ sampler: 0, target: { node: 3, path: 'rotation' } }];
    if (forward) { samplers.push({ input: acc(Float32Array.from([0, dur]), 'SCALAR', { min: [0], max: [dur] }), output: acc(Float32Array.from([0, 0, 0, 0, 0, forward]), 'VEC3') }); channels.push({ sampler: 1, target: { node: 2, path: 'translation' } }); }
    return { name, samplers, channels };
  };
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0 }, { name: 'Armature', scale: [2, 2, 2], children: [2] }, { name: 'Hips', children: [3] }, { name: 'Chest', translation: [0, 0.4, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: acc(Float32Array.from(b.pos), 'VEC3'), JOINTS_0: acc(joints, 'VEC4'), WEIGHTS_0: acc(weights, 'VEC4') }, indices: acc(Uint32Array.from(b.idx), 'SCALAR'), material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.85, 0.55, 0.2, 1] } }],
    skins: [{ joints: [2, 3], inverseBindMatrices: acc(ibm, 'MAT4') }],
    animations: [
      clip('CharacterArmature|Idle', 2, [0, 0.08, 0, -0.08, 0]),
      clip('CharacterArmature|Walk', 1, [0, 0.25, 0, -0.25, 0], 2),
      clip('CharacterArmature|Death', 1.5, [0, 0.8, 1.4]),
      clip('CharacterArmature|Sword_Slash', 0.8, [0, -0.9, 0.6, 0]),
      clip('CharacterArmature|Spin_Kick', 1, [0, 1.5, 3, 0]),
      clip('T-Pose', 0.1, [0, 0]),
    ],
    accessors, bufferViews,
  };
  json.buffers = [{ byteLength: at }];
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(chunks), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + bin.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, bin]);
}
export const WALKER = { name: 'Knight_Animated.glb', mimeType: 'model/gltf-binary', buffer: walkerGlb() };
