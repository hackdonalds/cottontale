import { describe, expect, it } from 'vitest';
import { DEFAULT_WORLD, RING, WORLD_IDS, buildRing, fieldColour, heightAt, noise2, waterColour, worldOf, worldSky } from './world';
import { moodEdits, parseTheme, type Known } from './theme';

const known: Known = { block: () => true, prop: () => true, mini: () => true, amb: () => true, gen: () => true };

describe('the world around the table', () => {
  it('reads what is stored, else the theme, else the default', () => {
    expect(worldOf('sea', 'cave')).toBe('sea');
    expect(worldOf('nonsense', 'cave')).toBe('cave');
    expect(worldOf(null, 42)).toBe(DEFAULT_WORLD);
  });

  it('meets the table level all round, so there is no seam', () => {
    for (const w of WORLD_IDS) {
      const r = buildRing(w, 'summer', 3);
      if (w === 'table') { expect(r).toBeNull(); continue; }
      const rows = RING.out + 1, p = r!.positions;
      for (let j = 0; j < RING.around; j++) {
        const v = j * rows;
        expect(p[v * 3 + 1]).toBe(0);
        // The first row lies on the table's square edge.
        expect(Math.max(Math.abs(p[v * 3]), Math.abs(p[v * 3 + 2]))).toBeCloseTo(RING.inner, 3);
        // The last on the circle where the haze takes over.
        const o = v + RING.out;
        expect(Math.hypot(p[o * 3], p[o * 3 + 2])).toBeCloseTo(RING.outer, 2);
      }
      expect(r!.index.length).toBe(RING.around * RING.out * 6);
      expect(Math.max(...r!.index)).toBeLessThan(p.length / 3);
      for (const c of r!.colors) expect(c >= 0 && c <= 1).toBe(true);
    }
  });

  it('faces up, and is the same for the same seed', () => {
    const r = buildRing('hills', 'summer', 1)!, p = r.positions, [a, b, c] = r.index;
    const u = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const v = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    expect(u[2] * v[0] - u[0] * v[2]).toBeGreaterThan(0); // the normal's y
    expect(buildRing('hills', 'summer', 1)!.positions).toEqual(p);
    expect(buildRing('hills', 'summer', 2)!.positions).not.toEqual(p);
  });

  it('gives each kind of world its shape', () => {
    const far = (w: Parameters<typeof heightAt>[0]) => Math.max(...Array.from({ length: 64 }, (_, i) => heightAt(w, 1, Math.cos(i) * 300, Math.sin(i) * 300, 200)));
    expect(far('mountains')).toBeGreaterThan(far('hills'));
    expect(far('cave')).toBeGreaterThan(60); // walls all round
    expect(heightAt('sea', 1, 120, 0, 24)).toBeLessThan(-0.35); // under the water just off the shore
    expect(waterColour('sea')).toMatch(/^#/);
    expect(waterColour('hills')).toBeNull();
    for (let i = 0; i < 200; i++) expect(Math.abs(noise2(5, i * 0.37, i * 0.91))).toBeLessThanOrEqual(1);
  });

  it('changes with the season, and leaves the table its wood', () => {
    expect(fieldColour('hills', 'winter')).not.toBe(fieldColour('hills', 'summer'));
    expect(fieldColour('table', 'summer')).toBeNull();
  });

  it('puts a dark roof over a cave and a dark room round the table', () => {
    const day = { top: '#4f7fbf', horizon: '#b9cbd8' };
    expect(worldSky('hills', day, '#000000')).toEqual(day);
    expect(worldSky('table', day, '#100e0d')).toEqual({ top: '#100e0d', horizon: '#100e0d' });
    expect(worldSky('cave', day, '#000000').top).toBe('#030303');
  });

  it('travels with a theme, and only a known one', () => {
    const base = { v: 1, id: 'x', name: 'X', mood: { sky: 'day', world: 'sea', light: { top: '#112233', horizon: 'nope' } } };
    const t = parseTheme(base, known)!;
    expect(t.mood.world).toBe('sea');
    expect(t.mood.light).toEqual({ top: '#112233' });
    expect(moodEdits(t)).toContainEqual(['world', 'sea']);
    const bare = parseTheme({ ...base, mood: { sky: 'day', world: 'moon' } }, known)!;
    expect(bare.mood.world).toBeUndefined();
    expect(moodEdits(bare).some(([k]) => k === 'world')).toBe(false); // leaves the board's own as it is
  });
});
