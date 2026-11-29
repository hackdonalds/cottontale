// Notices: a few short lines on the table, saying what just happened or what to do next. They
// take the place of the system lines that used to go to a closed log. Each fades by itself,
// and a touch never lands on one: the table underneath stays the table.
//
// The newest line is always `.notice` (the first one in the page); when another comes while it
// is still up, it steps down beside the older ones (`.notice-old`, at most two) and fades in its
// own time. A line about someone names them in their colour.

export interface Who { name: string; color: string }

export interface Notice {
  say(text: string, ms?: number, who?: Who): void;
  clear(): void;
  /** How long the newest line has still to stay, in ms (0: the line is free). */
  readonly left: number;
}

/** Lines on screen at most: the newest and two before it. More is a log, and the log is a drawer. */
export const MAX_LINES = 3;

export function mountNotice(root: HTMLElement): Notice {
  const el = document.createElement('div');
  el.className = 'notice';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  const stack = document.createElement('div');
  stack.className = 'notice-stack';
  root.append(el, stack);
  let timer: ReturnType<typeof setTimeout> | undefined, until = 0;
  const clear = () => { clearTimeout(timer); until = 0; el.classList.remove('show'); };
  /** The words of a line, in one piece (whoever watches the line sees each line arrive whole). */
  const words = (text: string, who?: Who) => {
    const span = document.createElement('span');
    if (who) {
      const b = document.createElement('b');
      b.textContent = who.name;
      b.style.color = who.color;
      span.append(b, ' ');
    }
    span.append(text);
    return span;
  };
  /** The line on screen steps down, and fades when its time is up. */
  function stepDown(ms: number): void {
    if (!el.classList.contains('show') || ms < 300) return;
    const old = document.createElement('div');
    old.className = 'notice-old';
    old.append(...el.childNodes);
    stack.prepend(old);
    while (stack.children.length > MAX_LINES - 1) stack.lastElementChild!.remove();
    setTimeout(() => { old.classList.add('gone'); setTimeout(() => old.remove(), 250); }, Math.min(ms, 4000));
  }
  return {
    say(text, ms = Math.min(6000, 1800 + text.length * 45), who) {
      const same = el.textContent === (who ? `${who.name} ${text}` : text);
      if (!same) stepDown(until - Date.now());
      el.replaceChildren(words(text, who));
      el.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(clear, ms);
      until = Date.now() + ms;
    },
    clear,
    get left() { return Math.max(0, until - Date.now()); },
  };
}
