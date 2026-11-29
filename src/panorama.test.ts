import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PANO, MAX_OWN_PANOS, TABLE, dirToUv, groundTile, groundedSphere, tileAzimuth, isEquirect, loadPanoramas, measure, ownPanoId, panoKey, parsePanorama,
  presetUrl, readOwnPanos, sunAngles, sunFromAngles, turnDir, uvToDir, worldOf, wrapLayout,
} from './panorama';
import { moodEdits, parseTheme, type Known } from './theme';

const { readFileSync } = await import('node:fs' as string) as { readFileSync: (path: string, enc?: string) => string };
const REF = { h: 'a'.repeat(64), n: 5000, m: 'image/webp' };
const base = { v: 1, id: 'me:dawn', name: 'Dawn', ref: REF, turn: 0, height: 14, exposure: 1, light: 'day', sky: '#7f9fc4', horizon: '#c6d2dc', ground: '#6b7a4e' };

describe('panoramas', () => {
  it('reads one strictly: clamped, its picture where it may be, or nothing', () => {
    const p = parsePanorama({ ...base, turn: -90, height: 900, exposure: 0, light: 'noon', sun: [0, 2, 0], sky: 'blue', extra: 1, tileSize: 99, tile: 'x.webp' })!;
    expect(p).toMatchObject({ turn: 270, height: 80, exposure: 0.25, light: 'day', sun: [0, 1, 0], sky: '#7f9fc4', tileSize: 16 });
    expect(p.tile).toBeUndefined(); // a table's own has its files as blobs, never as paths
    expect(p).not.toHaveProperty('extra');
    expect(parsePanorama({ ...base, ref: undefined })).toBeNull(); // no picture
    expect(parsePanorama({ ...base, ref: undefined, file: '../../etc/passwd.webp' })).toBeNull(); // never anywhere else
    expect(parsePanorama({ ...base, ref: undefined, file: 'https://x.test/a.webp' })).toBeNull();
    expect(parsePanorama({ ...base, ref: { ...REF, n: 9e9 } })).toBeNull(); // heavier than a panorama may be
    expect(parsePanorama({ ...base, id: TABLE })).toBeNull();
    expect(parsePanorama({ ...base, v: 2 })).toBeNull();
    expect(parsePanorama({ ...base, sun: [0, 0, 0] })!.sun).toBeUndefined();
  });

  it('keeps the table’s own under their own key, and only so many', () => {
    const rows: [string, unknown][] = Array.from({ length: MAX_OWN_PANOS + 3 }, (_, i) => [panoKey(`me:s${i}`), { ...base, id: `me:s${i}` }]);
    rows.unshift([panoKey('me:liar'), { ...base, id: 'me:other' }], [panoKey('me:preset'), { ...base, ref: undefined, file: 'x.webp' }]);
    const own = readOwnPanos(rows);
    expect(own.size).toBe(MAX_OWN_PANOS);
    expect(own.has('me:other') || own.has('me:liar') || own.has('me:preset')).toBe(false);
  });

  it('says what a board shows: its own, else its theme’s, else the default, if known', () => {
    const known = (id: string) => ['lilienstein', 'goegap'].includes(id);
    expect(worldOf('goegap', 'lilienstein', known)).toBe('goegap');
    expect(worldOf('nowhere', 'goegap', known)).toBe('goegap');
    expect(worldOf(TABLE, 'goegap', known)).toBe(TABLE);
    expect(worldOf(null, undefined, known)).toBe(DEFAULT_PANO);
    expect(worldOf(null, undefined, () => false)).toBe(TABLE); // before the presets have come
  });

  it('names a new one after its maker, never twice', () => {
    const taken = new Set(['anna:old-mill']);
    expect(ownPanoId('Anna!', 'Old Mill', (id) => taken.has(id))).toBe('anna:old-mill-2');
    expect(ownPanoId('', '***', () => false)).toBe('gm:sky');
    expect(parsePanorama({ ...base, id: ownPanoId('x'.repeat(40), 'y'.repeat(80), () => false) })).not.toBeNull();
  });

  it('finds directions in the picture as three.js does, and back', () => {
    expect(dirToUv(1, 0, 0)).toEqual([0.5, 0.5]);
    expect(dirToUv(0, 1, 0)[1]).toBeCloseTo(0);
    for (const [u, v] of [[0.1, 0.3], [0.75, 0.6], [0.5, 0.45]]) {
      const [x, y, z] = uvToDir(u, v), [u2, v2] = dirToUv(x, y, z);
      expect(u2).toBeCloseTo(u, 6);
      expect(v2).toBeCloseTo(v, 6);
    }
    const t = turnDir([1, 0, 0], 90);
    expect(t[0]).toBeCloseTo(0); expect(t[2]).toBeCloseTo(1);
    const back = turnDir(t, -90);
    expect(back[0]).toBeCloseTo(1);
    expect(sunAngles(sunFromAngles(120, 35))).toEqual([120, 35]);
  });

  it('presses the sphere onto the ground under its centre, and leaves the sky round', () => {
    const { positions: p, index } = groundedSphere(300, 14, 32, 24);
    let low = Infinity, far = 0;
    for (let i = 0; i < p.length; i += 3) {
      low = Math.min(low, p[i + 1]);
      far = Math.max(far, Math.hypot(p[i], p[i + 1] - 14, p[i + 2]));
    }
    expect(low).toBeGreaterThanOrEqual(-300); // the far, flat part near the horizon may dip below; the ground itself is y = 0
    expect(far).toBeCloseTo(300, 3);
    // Straight down from the centre is the ground right under it.
    const last = p.length - 3;
    expect(p[last + 1]).toBeCloseTo(0);
    // Every point still looks the way the sphere's would: the ground rows lie on y = 0.
    const onGround = [...Array(p.length / 3).keys()].filter((i) => Math.abs(p[i * 3 + 1]) < 1e-6).length;
    expect(onGround).toBeGreaterThan(100);
    expect(Math.max(...index)).toBeLessThan(p.length / 3);
  });

  it('wraps an ordinary photo round, mirrored copies in an even count', () => {
    expect(isEquirect(4096, 2048)).toBe(true);
    expect(isEquirect(4000, 3000)).toBe(false);
    const l = wrapLayout(4000, 3000, 2048, 1024, 0.5, 0.5);
    expect(l.copies % 2).toBe(0);
    expect(l.cw * l.copies).toBeCloseTo(2048);
    expect(l.ch).toBe(512);
    expect(l.y).toBe(256); // horizon in the middle of the photo, on the panorama's horizon
    expect(wrapLayout(100, 2000, 2048, 1024).copies).toBeGreaterThanOrEqual(1);
  });

  it('measures a picture: its colours, its light, its sun', () => {
    const w = 64, h = 32, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, up = y < h / 2;
      px.set(up ? [90, 140, 220, 255] : [80, 110, 60, 255], i);
    }
    px.set([255, 255, 255, 255], (8 * w + 48) * 4); // a sun, up and round to the right
    const m = measure(px, w, h);
    expect(m.light).toBe('day');
    expect(m.ground).toBe('#506e3c');
    expect(m.sun![1]).toBeGreaterThan(0.5);
    const night = measure(new Uint8ClampedArray(w * h * 4).fill(10), w, h);
    expect(night.light).toBe('night');
    expect(night.sun).toBeUndefined();
  });

  it('loads the presets that ship, every one of them readable', async () => {
    const list = await loadPanoramas('public/skies', async (url) => JSON.parse(readFileSync(url, 'utf8')));
    expect(list.length).toBeGreaterThanOrEqual(6);
    for (const p of list) {
      expect(p.file).toBeTruthy();
      expect(() => readFileSync(presetUrl('public/skies', p.file!))).not.toThrow();
      expect(() => readFileSync(presetUrl('public/skies', p.file!, true))).not.toThrow();
      expect(() => readFileSync(`public/skies/${p.thumb}`)).not.toThrow();
      expect(() => readFileSync(`public/skies/${p.tile}`)).not.toThrow();
      expect(p.credit).toMatch(/CC0/);
    }
    expect(list.some((p) => p.id === DEFAULT_PANO)).toBe(true);
  });

  it('sees the ground from straight above, only ever from below the horizon', () => {
    // A panorama whose sky is red and whose ground is green, with a blue stripe on the ground straight along +x.
    const w = 128, h = 64, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const stripe = y > h / 2 && Math.abs(x - w / 2) < 3;
      px.set(y < h / 2 ? [255, 0, 0, 255] : stripe ? [0, 0, 255, 255] : [0, 200, 0, 255], (y * w + x) * 4);
    }
    const t = groundTile(px, w, h, 16, 0);
    let red = 0, blue = 0;
    for (let i = 0; i < t.length; i += 4) { if (t[i] > 100) red++; if (t[i + 2] > 100) blue++; }
    expect(red).toBe(0); // never the sky
    expect(blue).toBeGreaterThan(0); // looking out along +x, the stripe runs down the middle
    expect(groundTile(px, w, h, 16, 90).filter((_, i) => i % 4 === 2 && _ > 100).length).toBeLessThan(blue); // looking elsewhere, it does not
    expect(tileAzimuth()).toBe(0);
    expect(tileAzimuth([1, 0, 0])).toBe(90); // at right angles to the sun
  });

  it('travels with a theme', () => {
    const known: Known = { block: () => true, prop: () => true, mini: () => true, amb: () => true, gen: () => true };
    const t = parseTheme({ v: 1, id: 'x', name: 'X', mood: { sky: 'day', world: 'goegap' } }, known)!;
    expect(t.mood.world).toBe('goegap');
    expect(moodEdits(t)).toContainEqual(['world', 'goegap']);
    expect(parseTheme({ v: 1, id: 'x', name: 'X', mood: { world: 'NOT AN ID!' } }, known)!.mood.world).toBeUndefined();
  });
});
