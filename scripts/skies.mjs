// Make the panorama presets (public/skies) from HDR photographs.
//
//   node scripts/skies.mjs <folder of <id>_2k.hdr files>
//
// Each HDR is read and tone-mapped in a browser page (so the measuring is the app's own,
// src/panorama.ts), and written as <id>.webp (2048×1024), <id>-1k.webp (for the Fast tier),
// <id>-thumb.webp (512×256), <id>-ground.webp (the ground under the table, from above, 512²) and <id>.json. index.json lists them. The HDRs themselves are not
// kept: they are tens of megabytes each. The ones shipped are CC0, from Poly Haven (polyhaven.com).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { launch } from './e2e-lib.mjs';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/skies.mjs <folder of <id>_2k.hdr>'); process.exit(1); }
const out = 'public/skies';
mkdirSync(out, { recursive: true });

/** What each one is called, who took it, and how it sits round the table (`turn` faces its best side to the default camera; `key` is how bright its ground is drawn). */
const SKIES = [
  { id: 'lilienstein', name: 'Meadow', credit: 'Andreas Mischok', turn: 0, height: 14, key: 0.2 },
  { id: 'alps_field', name: 'Alpine valley', credit: 'Andreas Mischok', turn: 0, height: 14, key: 0.2 },
  { id: 'misty_pines', name: 'Misty pines', credit: 'Greg Zaal', turn: 0, height: 10, key: 0.18 },
  { id: 'autumn_forest_04', name: 'Autumn wood', credit: 'Alexander Scholten', turn: 0, height: 10, key: 0.2 },
  { id: 'umhlanga_sunrise', name: 'Shore at dawn', credit: 'Greg Zaal', turn: 0, height: 14, key: 0.2, light: 'dusk' },
  { id: 'goegap', name: 'Desert', credit: 'Greg Zaal', turn: 0, height: 14, key: 0.22 },
  { id: 'kiara_1_dawn', name: 'Red rocks at dawn', credit: 'Greg Zaal', turn: 0, height: 14, key: 0.18, light: 'dusk' },
  { id: 'snowy_field', name: 'Snowfield', credit: 'Andreas Mischok', turn: 0, height: 14, key: 0.32 },
  { id: 'dikhololo_night', name: 'Nightfall', credit: 'Greg Zaal', turn: 0, height: 14, key: 0.022, light: 'night' },
];

const vite = await createServer({ server: { port: 0 }, logLevel: 'error' });
await vite.listen();
const base = vite.resolvedUrls.local[0];
const browser = await launch();
const page = await browser.newPage();
await page.route('**/__hdr/*', (route) => route.fulfill({ body: readFileSync(join(src, `${route.request().url().split('/').pop()}_2k.hdr`)), contentType: 'application/octet-stream' }));
await page.goto(base + 'src/panorama.ts'); // any page of the server: the code below imports what it needs

const made = [];
for (const s of SKIES) {
  const r = await page.evaluate(async (s) => {
    const { measure, groundTile, tileAzimuth, PANO_BYTES, THUMB_BYTES, TILE_W, TILE_BYTES } = await import('/src/panorama.ts');
    const bytes = new Uint8Array(await (await fetch(`/__hdr/${s.id}`)).arrayBuffer());
    // ---- read the Radiance HDR (RGBE, run-length encoded scanlines) ----
    let p = 0;
    const line = () => { let t = ''; while (bytes[p] !== 10) t += String.fromCharCode(bytes[p++]); p++; return t; };
    let l;
    while ((l = line()) !== '') if (p > 4096) throw new Error('no header');
    const [, h, w] = line().match(/-Y (\d+) \+X (\d+)/).map(Number);
    const rgb = new Float32Array(w * h * 3), scan = new Uint8Array(w * 4);
    for (let y = 0; y < h; y++) {
      if (bytes[p] !== 2 || bytes[p + 1] !== 2) throw new Error('not RLE');
      p += 4;
      for (let c = 0; c < 4; c++) {
        for (let x = 0; x < w;) {
          let n = bytes[p++];
          if (n > 128) { n -= 128; const v = bytes[p++]; while (n--) scan[(x++) * 4 + c] = v; } else { while (n--) scan[(x++) * 4 + c] = bytes[p++]; }
        }
      }
      for (let x = 0; x < w; x++) {
        const e = scan[x * 4 + 3], f = e ? Math.pow(2, e - 136) : 0, i = (y * w + x) * 3;
        rgb[i] = scan[x * 4] * f; rgb[i + 1] = scan[x * 4 + 1] * f; rgb[i + 2] = scan[x * 4 + 2] * f;
      }
    }
    // ---- expose for the ground near the table (from 15° to 60° below the horizon), then a filmic curve ----
    const L = (i) => rgb[i] * 0.2126 + rgb[i + 1] * 0.7152 + rgb[i + 2] * 0.0722;
    let sum = 0, n = 0;
    for (let y = Math.floor(h * (0.5 + 15 / 180)); y < h * (0.5 + 60 / 180); y++) for (let x = 0; x < w; x += 4) { sum += Math.log(1e-4 + L((y * w + x) * 3)); n++; }
    const scale = s.key / Math.exp(sum / n);
    const aces = (x) => Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
    const srgb = (x) => Math.round(255 * Math.min(1, x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
    const img = new ImageData(w, h);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      img.data[j] = srgb(aces(rgb[i] * scale)); img.data[j + 1] = srgb(aces(rgb[i + 1] * scale)); img.data[j + 2] = srgb(aces(rgb[i + 2] * scale)); img.data[j + 3] = 255;
    }
    const m = measure(img.data, w, h);
    // The sun from the HDR itself (the tone-mapped picture clips it): the brightest pixel above the horizon, if it outshines the sky.
    let best = 0, bi = 0, skySum = 0, skyN = 0;
    for (let y = 0; y < h / 2; y++) for (let x = 0; x < w; x++) { const v = L((y * w + x) * 3); skySum += v; skyN++; if (v > best) { best = v; bi = y * w + x; } }
    const { uvToDir } = await import('/src/panorama.ts');
    const sun = best > 30 * (skySum / skyN) ? uvToDir(((bi % w) + 0.5) / w, (Math.floor(bi / w) + 0.5) / h).map((v) => Math.round(v * 1000) / 1000) : undefined;
    // ---- write: the picture, a smaller one for the Fast tier, and a thumbnail ----
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d').putImageData(img, 0, 0);
    const enc = async (W, max, q = 0.86) => {
      const c = new OffscreenCanvas(W, W / 2), g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cv, 0, 0, W, W / 2);
      for (; ; q -= 0.06) { const b = await c.convertToBlob({ type: 'image/webp', quality: q }); if (b.size <= max || q < 0.4) return [...new Uint8Array(await b.arrayBuffer())]; }
    };
    // The ground under the table: a square of it from straight above, away from the photographer's shadow.
    const t = new OffscreenCanvas(TILE_W, TILE_W);
    t.getContext('2d').putImageData(new ImageData(groundTile(img.data, w, h, TILE_W, tileAzimuth(sun)), TILE_W, TILE_W), 0, 0);
    let tile;
    for (let q = 0.84; ; q -= 0.08) { const b = await t.convertToBlob({ type: 'image/webp', quality: q }); if (b.size <= TILE_BYTES || q < 0.4) { tile = [...new Uint8Array(await b.arrayBuffer())]; break; } }
    return { meta: { ...m, sun }, tile, full: await enc(2048, PANO_BYTES), small: await enc(1024, PANO_BYTES / 3), thumb: await enc(512, THUMB_BYTES, 0.8) };
  }, s);
  writeFileSync(join(out, `${s.id}.webp`), Buffer.from(r.full));
  writeFileSync(join(out, `${s.id}-1k.webp`), Buffer.from(r.small));
  writeFileSync(join(out, `${s.id}-thumb.webp`), Buffer.from(r.thumb));
  writeFileSync(join(out, `${s.id}-ground.webp`), Buffer.from(r.tile));
  const json = {
    v: 1, id: s.id, name: s.name, credit: `${s.credit}, Poly Haven (CC0)`, file: `${s.id}.webp`, thumb: `${s.id}-thumb.webp`, tile: `${s.id}-ground.webp`, tileSize: s.tileSize ?? 2.5,
    turn: s.turn, height: s.height, exposure: 1, light: s.light ?? r.meta.light,
    ...(r.meta.sun && { sun: r.meta.sun }), sky: r.meta.sky, horizon: r.meta.horizon, ground: r.meta.ground,
  };
  writeFileSync(join(out, `${s.id}.json`), JSON.stringify(json, null, 1) + '\n');
  made.push(s.id);
  console.log(`${s.id}: ${(r.full.length / 1024) | 0} kB, ${(r.small.length / 1024) | 0} kB, thumb ${(r.thumb.length / 1024) | 0} kB, ${json.light}${json.sun ? `, sun ${json.sun}` : ''}`);
}
writeFileSync(join(out, 'index.json'), JSON.stringify(made) + '\n');
await browser.close();
await vite.close();
