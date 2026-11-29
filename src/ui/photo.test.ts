import { describe, expect, it } from 'vitest';
import { photoName } from './photo';

describe('photo mode', () => {
  it('names a picture by when it was taken', () => {
    expect(photoName(new Date(2026, 10, 29, 21, 5))).toBe('cottontale-2026-11-29-2105.jpg');
  });
});
