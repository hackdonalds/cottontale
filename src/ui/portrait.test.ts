import { describe, expect, it } from 'vitest';
import { portraitOf } from './portrait';

describe('the portrait', () => {
  it('shows the selected figure if it is the player\'s own, else their first, else nothing', () => {
    expect(portraitOf([], null)).toBeNull();
    expect(portraitOf([], 'x')).toBeNull();
    expect(portraitOf(['a', 'b'], null)).toBe('a');
    expect(portraitOf(['a', 'b'], 'b')).toBe('b');
    expect(portraitOf(['a', 'b'], 'goblin')).toBe('a'); // looking at someone else's figure does not change whose hero this is
  });
});
