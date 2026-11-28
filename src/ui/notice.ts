// Notices: one line on the table, saying what just happened or what to do next. It takes the
// place of the system lines that used to go to a closed log. One at a time, it fades by
// itself, and a touch never lands on it: the table underneath stays the table.

export interface Notice {
  say(text: string, ms?: number): void;
  clear(): void;
  /** How long the line on screen has still to stay, in ms (0: the line is free). */
  readonly left: number;
}

export function mountNotice(root: HTMLElement): Notice {
  const el = document.createElement('div');
  el.className = 'notice';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  root.append(el);
  let timer: ReturnType<typeof setTimeout> | undefined, until = 0;
  const clear = () => { clearTimeout(timer); until = 0; el.classList.remove('show'); };
  return {
    say(text, ms = Math.min(6000, 1800 + text.length * 45)) {
      el.textContent = text;
      el.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(clear, ms);
      until = Date.now() + ms;
    },
    clear,
    get left() { return Math.max(0, until - Date.now()); },
  };
}
