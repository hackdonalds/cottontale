import { describe, expect, it, vi } from 'vitest';
import { MAX_SEEN, MAX_WAITING, done, mountHints, next, offer, readSeen, start, withdraw, type Hints } from './hints';
import type { Notice } from './notice';

const h = (id: string) => ({ id, text: `about ${id}` });
/** Show whatever is next and let it have its time. */
const show = (st: Hints): [Hints, string | null] => { const [a, hint] = next(st); return [done(a), hint?.id ?? null]; };

describe('hints', () => {
  it('shows one at a time, in the order their moments came', () => {
    let st = offer(offer(start(), h('build')), h('brush'));
    const [a, first] = next(st);
    expect(first?.id).toBe('build');
    expect(a.showing).toBe('build');
    expect(next(a)[1]).toBeNull(); // the screen is taken
    let second: string | null;
    [st, second] = show(done(a));
    expect(second).toBe('brush');
    expect(show(st)[1]).toBeNull();
    expect(st.seen).toEqual(['build', 'brush']);
  });

  it('shows each once per device', () => {
    let st = offer(start(['build']), h('build'));
    expect(st.queue).toEqual([]);
    st = offer(offer(st, h('dice')), h('dice'));
    expect(st.queue.length).toBe(1);
    const [a] = next(st);
    expect(offer(a, h('dice'))).toBe(a); // on screen: not again
    expect(offer(done(a), h('dice')).queue).toEqual([]);
    expect(readSeen(JSON.stringify(done(a).seen))).toEqual(['build', 'dice']);
  });

  it('is never a tour: few wait, and one whose moment passed waits for the next time', () => {
    let st = start();
    for (const id of ['a', 'b', 'c', 'd']) st = offer(st, h(id));
    expect(st.queue.map((q) => q.id)).toEqual(['a', 'b', 'c', 'd'].slice(0, MAX_WAITING));
    st = withdraw(st, 'a');
    expect(withdraw(st, 'nope')).toBe(st);
    const [after, shown] = show(st);
    expect(shown).toBe('b');
    expect(after.seen).toEqual(['b']); // 'a' was never shown, so it may still be
    expect(offer(after, h('a')).queue.map((q) => q.id)).toEqual(['a']);
  });

  it('reads what local storage held as untrusted', () => {
    expect(readSeen(null)).toEqual([]);
    expect(readSeen('{')).toEqual([]);
    expect(readSeen('{"a":1}')).toEqual([]);
    expect(readSeen('["a",3,null,"b"]')).toEqual(['a', 'b']);
    expect(readSeen(JSON.stringify(Array.from({ length: MAX_SEEN + 9 }, (_, i) => `h${i}`))).length).toBe(MAX_SEEN);
  });

  it('never takes the line from what was just said: a hint waits until the notice has had its time', () => {
    vi.useFakeTimers();
    try {
      const said: string[] = [];
      let until = 0;
      const notice: Notice = { say: (t, ms = 3000) => { said.push(t); until = Date.now() + ms; }, clear: () => { until = 0; }, get left() { return Math.max(0, until - Date.now()); } };
      const kept = new Map<string, string>(), hints = mountHints(notice, { get: (k) => kept.get(k) ?? null, set: (k, v) => void kept.set(k, v) });
      hints.hint('build', 'Tap a piece to change it.');
      vi.advanceTimersByTime(1000);
      notice.say('Drag over the pieces to select.', 3000); // the user did something, and is told what to do next
      vi.advanceTimersByTime(2500);
      expect(said).toEqual(['Drag over the pieces to select.']); // the hint's turn came, but the line was taken
      vi.advanceTimersByTime(1500);
      expect(said.at(-1)).toBe('Tap a piece to change it.'); // once it was free
      expect(JSON.parse(kept.get('hints')!)).toEqual(['build']);
    } finally { vi.useRealTimers(); }
  });
});
