// A player's own character, always at hand: a small portrait in the top corner — its face,
// ringed in its colour, with its hit points — the way a board game keeps your hero's card in
// front of you. A tap opens its sheet when the table plays by rules, and otherwise brings the
// figure into view and selects it. It takes the place of the dock's Sheet slot, so the dock
// loses a slot rather than the table gaining a row. Only for a seated player with a figure of
// their own on this board, and only while no drawer is up.

import { MINIS } from '../catalog';
import type { MiniVal } from '../rules';
import type { Ctx } from './buildSheets';
import { esc, h } from './dom';
import { thumb } from './face';

/** The figure the portrait shows: the selected one if it is this player's own, else their first. Pure. */
export function portraitOf(mine: readonly string[], selected: string | null): string | null {
  return selected && mine.includes(selected) ? selected : mine[0] ?? null;
}

export interface Portrait { render(): void; el: HTMLElement; readonly shown: boolean }

export function mountPortrait(root: HTMLElement, { s, drawer }: Ctx): Portrait {
  const el = h('button', { type: 'button', class: 'portrait', hidden: true });
  root.append(el);
  let id: string | null = null, drawn = '';
  el.onclick = () => {
    if (!id) return;
    if (s.system()) { s.openSheet(id); return; }
    s.board.focusMini(id);
    s.board.select(id);
  };
  function render(): void {
    const mine = s.full() || s.display ? [] : s.myMinis();
    id = portraitOf(mine, s.board.selected);
    const v = id ? s.store.get<MiniVal>(`m:${id}`) : null;
    el.hidden = !v || drawer.id !== null;
    if (!v) return;
    const name = v.n || MINIS[v.k]?.name || 'Figure', pic = thumb(`m_${v.k}`);
    const hp = v.hp ?? v.mhp, low = hp !== undefined && v.mhp ? hp / v.mhp <= 0.3 : false;
    const html = `<i style="--c:${esc(v.c)};${pic ?? ''}">${pic ? '' : esc(MINIS[v.k]?.icon ?? '')}</i><span><b>${esc(name)}</b>${hp !== undefined ? `<small class="${low ? 'low' : ''}">♥ ${hp}${v.mhp !== undefined ? `/${v.mhp}` : ''}</small>` : ''}${v.cn?.length ? `<small>${v.cn.length} condition${v.cn.length === 1 ? '' : 's'}</small>` : ''}</span>`;
    if (html !== drawn) { drawn = html; el.innerHTML = html; }
    el.title = s.system() ? `${name}: open the sheet` : `${name}: find on the table`;
    el.setAttribute('aria-label', el.title);
  }
  return { render, el, get shown() { return !el.hidden; } };
}
