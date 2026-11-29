// Photo mode: the chrome steps aside and the whole screen is the table, to frame a picture of
// the scene with the usual two fingers. One round button takes it and hands it to the phone's
// share sheet (or saves it where there is none); the cross, Escape or the phone's back gesture
// (a drawer-like history entry is not used: nothing here is a page) brings the chrome back.
// Nothing is written to the table, and the picture never leaves the device unless shared.

import './photo.css';
import type { Ctx } from './buildSheets';
import { h, ico } from './dom';

/** The file name of a picture taken now: "cottontale-2026-11-29-2130.jpg". Pure. */
export function photoName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `cottontale-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.jpg`;
}

export function openPhoto({ s, drawer }: Ctx): void {
  if (document.body.classList.contains('photo')) return;
  drawer.close();
  s.deselect();
  const said = h('span', { class: 'said', role: 'status', text: 'Frame the scene with two fingers' });
  const shutter = h('button', { type: 'button', class: 'shutter', title: 'Take the picture', 'aria-label': 'Take the picture' });
  const close = h('button', { type: 'button', class: 'close', title: 'Back to the table', 'aria-label': 'Back to the table', html: ico('x') });
  const bar = h('div', { class: 'photo-bar' }, close, shutter, said);
  document.body.append(bar);
  document.body.classList.add('photo');
  const flash = h('div', { class: 'photo-flash' });
  const end = () => {
    document.body.classList.remove('photo');
    bar.remove();
    flash.remove();
    removeEventListener('keydown', key);
    dispatchEvent(new Event('resize')); // the chrome measures what it covers again (app.ts)
  };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); };
  addEventListener('keydown', key);
  close.onclick = end;
  shutter.onclick = async () => {
    shutter.disabled = true;
    const blob = await s.board.snapshot();
    document.body.append(flash);
    flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
    if (!blob) { said.textContent = 'This device could not take the picture.'; shutter.disabled = false; return; }
    const file = new File([blob], photoName(new Date()), { type: 'image/jpeg' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Cottontale' }); said.textContent = 'Shared.'; }
      else { save(file); said.textContent = 'Saved to your downloads.'; }
    } catch { said.textContent = 'Not shared. Take another?'; } // (the share sheet was dismissed)
    shutter.disabled = false;
  };
}

function save(file: File): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
