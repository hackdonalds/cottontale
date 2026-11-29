import { describe, expect, it } from 'vitest';
import { GROUND, LIQUID } from '../lands';
import { landPixels } from './landface';

describe('the picture of a land', () => {
  const n = 32, at = (px: Uint8ClampedArray, x: number, y: number) => [...px.slice((y * n + x) * 4, (y * n + x) * 4 + 4)];
  it('is a slab with clear corners, the same every time', () => {
    const px = landPixels({ ground: GROUND.grass }, n);
    expect(at(px, 0, 0)[3]).toBe(0);
    expect(at(px, n - 1, n - 1)[3]).toBe(0);
    expect(at(px, n / 2, 11)[3]).toBe(255); // its top
    expect(at(px, n / 2 - 6, 22)[3]).toBe(255); // its side
    expect(landPixels({ ground: GROUND.grass }, n)).toEqual(px);
  });
  it('differs from one land to the next, and draws every one there is', () => {
    const seen = new Set<string>();
    for (const g of Object.values(GROUND)) seen.add(landPixels({ ground: g }, n).join());
    for (const l of Object.values(LIQUID)) seen.add(landPixels({ liquid: l }, n).join());
    expect(seen.size).toBe(Object.keys(GROUND).length + Object.keys(LIQUID).length);
  });
  it('shows grass green on top and earth below', () => {
    const px = landPixels({ ground: GROUND.grass }, n), [r, g] = at(px, n / 2, 11), [r2, g2] = at(px, n / 2 - 6, 24);
    expect(g).toBeGreaterThan(r);
    expect(r2).toBeGreaterThan(g2);
  });
});
