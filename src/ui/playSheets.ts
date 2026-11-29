// What Play's slots open: dice and chat, the fight tracker, the number pad for hit points,
// the tools (ruler, fog, floors), a mini's details, and the GM's quick board. Each is a
// drawer; the turn strip is the one thing that stays on the table during a fight.

import { EMOTES, type MiniVal, type Sky } from '../board';
import { MINIS, PLAYER_COLORS } from '../catalog';
import { moveInOrder } from '../rules';
import { SHOTS } from '../shots';
import { SOUNDSCAPES } from '../sound';
import { atmo, REACH, setAtmo, SUN_I, SUN_UP, type SunSet } from '../theme';
import { TABLE } from '../panorama';
import { panoStrip } from './skyPage';
import { btn, esc, h, ico } from './dom';
import { thumb } from './face';
import { openPhoto } from './photo';
import type { Ctx } from './buildSheets';
import type { DrawerOpts } from './drawer';
import { dragHandle } from './reorder';
import { renderSoundboard } from './soundPage';

const nameOf = (v: MiniVal) => v.n || MINIS[v.k]?.name || 'Figure';
const hpText = (v: MiniVal) => (v.hp === undefined && v.mhp === undefined ? '–' : `${v.hp ?? v.mhp}${v.mhp === undefined ? '' : `/${v.mhp}`}`);

/** The dice and chat log: lines are kept here, so the drawer can open on what was missed. */
export class Log {
  lines: string[] = [];
  unread = 0;
  /** Where the lines are on screen while the drawer is open. A new one goes straight in: a drawer is not redrawn while someone types in it, and whoever just sent a message is still in the chat box. */
  view: HTMLElement | null = null;
  onChange: () => void = () => {};
  add(html: string, mine = false): void {
    this.lines.push(html);
    if (this.lines.length > 200) this.lines.shift();
    if (this.view?.isConnected) {
      if (this.lines.length === 1) this.view.replaceChildren(); // the "Rolls and messages show here" line makes way
      this.view.append(h('div', { html }));
      this.view.scrollTop = this.view.scrollHeight;
    }
    if (!mine) this.unread++;
    this.onChange();
  }
}

/** Dice: pick some up, then drag on the table and let go. Chat sits under them. */
export function diceSheet({ s, drawer }: Ctx, log: Log): DrawerOpts {
  const D: [number, string][] = [[2, 'coin'], [4, 'd4'], [6, 'd6'], [8, 'd8'], [10, 'd10'], [12, 'd12'], [20, 'd20'], [100, 'd100']];
  return {
    title: 'Dice and chat',
    render(body) {
      log.unread = 0;
      const msgs = h('div', { class: 'msgs', html: log.lines.slice(-60).map((l) => `<div>${l}</div>`).join('') || '<div class="hint">Rolls and messages show here.</div>' });
      log.view = msgs;
      const n = s.dice.count();
      const hand = h('p', { class: 'hint', text: n ? `${s.dice.text()} in hand — drag on the table and let go to throw` : 'Tap dice to pick them up' });
      const sys = s.system(); // the tray offers the dice the game uses
      const dice = h('div', { class: 'dice' }, ...D.filter(([sides]) => !sys || sys.dice.includes(sides)).map(([sides, label]) => btn(label, () => { s.dice.pickUp(sides); void s.dice.armShake(); drawer.redraw(); })),
        btn('', () => { s.dice.empty(); drawer.redraw(); }, { icon: 'x', title: 'Put the dice back', disabled: !n }));
      const extras = h('div', { class: 'chips' },
        s.full() && btn('Secret', () => { s.dice.secret = !s.dice.secret; drawer.redraw(); }, { icon: 'eyeoff', on: s.dice.secret, title: 'Roll in secret: players see blank dice' }),
        s.full() && btn('Boulder', () => { s.armBoulder(!s.board.boulderArmed); }, { on: s.board.boulderArmed, title: 'Boulder trap: press where it starts and flick' }),
        s.dice.canShake() && btn('Shake', () => { s.dice.setShake(!s.dice.shake); drawer.redraw(); }, { icon: 'buzz', on: s.dice.shake, title: 'Shake the phone to throw' }),
      );
      const input = h('input', { maxlength: 300, placeholder: 'Say something… /r 2d6+3 · /w name hi', 'aria-label': 'Chat', autocomplete: 'off', enterkeyhint: 'send' });
      const form = h('form', { onsubmit: (e) => { e.preventDefault(); const t = input.value; input.value = ''; s.chat(t); msgs.scrollTop = msgs.scrollHeight; } }, input);
      body.append(msgs, hand, dice, extras, form);
      msgs.scrollTop = msgs.scrollHeight;
    },
  };
}

/** A number pad: type an amount, then say what it is. */
export function keypadSheet({ s, drawer, notice }: Ctx, ids: () => string[], back?: () => void): DrawerOpts {
  let n = '';
  const targets = () => ids().map((id) => s.store.get<MiniVal>(`m:${id}`)).filter((v): v is MiniVal => !!v);
  return {
    title: 'Hit points', stay: true,
    render(body) {
      const t = targets();
      const who = t.length === 1 ? `${nameOf(t[0])} · ${hpText(t[0])}` : `${t.length} figures`;
      const amount = () => Math.min(9999, +n || 0);
      const apply = (sign: number) => { if (!amount()) return notice.say('Type an amount first.'); s.hurt(sign * amount(), ids()); notice.say(`${sign < 0 ? 'Damage' : 'Healing'} ${amount()} · ${who.split(' · ')[0]}`); n = ''; if (back) back(); else drawer.redraw(); };
      const set = (key: 'hp' | 'mhp') => { for (const id of ids()) { const v = s.store.get<MiniVal>(`m:${id}`); if (v && s.mine(v)) s.board.write([[`m:${id}`, { ...v, [key]: amount(), ...(key === 'mhp' && v.hp === undefined ? { hp: amount() } : {}) }]]); } n = ''; drawer.redraw(); };
      body.append(
        h('div', { class: 'readout' }, h('span', { text: who }), h('b', { text: n || '0' })),
        h('div', { class: 'keys' },
          ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => btn(d, () => { if (n.length < 4) n += d; drawer.redraw(); })),
          btn('', () => { n = n.slice(0, -1); drawer.redraw(); }, { icon: 'back', title: 'Delete a digit' }), btn('0', () => { if (n && n.length < 4) n += '0'; drawer.redraw(); }), btn('Max', () => set('mhp'), { title: 'Set the maximum to this' }),
        ),
        h('div', { class: 'chips big' }, btn('Damage', () => apply(-1), { cls: 'hurt' }), btn('Heal', () => apply(1), { cls: 'heal' }), btn('Set', () => set('hp'), { title: 'Set hit points to this' })),
      );
    },
  };
}

/** The fight: who is in it, in what order, and how they are doing. */
export function fightSheet(ctx: Ctx): DrawerOpts {
  const { s, drawer, notice } = ctx;
  const { store, board } = s;
  const picked = new Set<string>();
  // Rearranging the order by hand: `moving` is the row whose grip was tapped (it shows Move up /
  // Move down), `held` the drawer's content while a row is being dragged, so that a redraw
  // from elsewhere puts the same rows back instead of pulling them from under the finger.
  let moving: string | null = null, held: Node[] | null = null;
  const moveTo = (id: string, to: number) => { if (s.full()) board.commit(moveInOrder(store, id, to)); drawer.redraw(); };
  const GRIP = '<svg viewBox="0 0 24 24"><path d="M8 8h8M8 12h8M8 16h8"/></svg>';
  const all = () => [...store.keys('m:')].map((k) => ({ id: k.slice(2), v: store.get<MiniVal>(k)! })).filter((m) => m.v && (s.full() || !m.v.h));
  const roll = () => (crypto.getRandomValues(new Uint32Array(1))[0] % 20) + 1;
  const join = (ms: { id: string; v: MiniVal }[]) => { board.commit(ms.filter((m) => m.v.ini === undefined).map((m) => [`m:${m.id}`, { ...m.v, ini: roll() }])); };
  const self: DrawerOpts = {
    title: 'Fight', stay: true,
    render(body) {
      if (held) { body.append(...held); return; }
      const f = s.fight(), gm = s.full(), minis = all();
      const inFight = new Set(f.order.map((o) => o.id)), out = minis.filter((m) => !inFight.has(m.id));
      for (const id of [...picked]) if (!minis.some((m) => m.id === id)) picked.delete(id);
      if (!gm || !inFight.has(moving ?? '')) moving = null;
      if (!minis.length) { body.append(h('p', { class: 'hint', text: 'No figures on this board yet. Place some in Build → Place.' })); return; }
      if (gm) body.append(h('div', { class: 'chips' },
        btn(f.order.length ? 'Add the rest' : 'Start: everyone rolls', () => { join(out); if (!s.fight().current) s.next(); }, { icon: 'swords', cls: f.order.length ? '' : 'primary', disabled: !out.length }),
        f.order.length > 0 && btn(f.current ? 'Next turn' : 'Begin', () => s.next(), { icon: 'next' }),
        f.order.length > 0 && btn('End fight', () => { s.endFight(); }, { icon: 'x' }),
      ));
      if (f.current) body.append(h('p', { class: 'hint', text: `Round ${f.round} — tap figures to pick targets, then Damage or Heal` }));
      const row = (m: { id: string; v: MiniVal }, on: boolean) => {
        const ini = h('input', { type: 'number', inputmode: 'numeric', class: 'ini', placeholder: '–', 'aria-label': `Initiative of ${nameOf(m.v)}`, value: m.v.ini ?? '', disabled: !gm,
          onchange: () => { const n = Math.round(+ini.value), { ini: _, io: __, ...rest } = m.v; board.commit([[`m:${m.id}`, ini.value.trim() === '' || !Number.isFinite(n) ? rest : { ...rest, ini: Math.max(-99, Math.min(999, n)) }]]); } });
        const who = h('button', { type: 'button', class: 'grow who', 'aria-pressed': String(picked.has(m.id)), html: `<i style="background:${esc(m.v.c)}"></i><span>${esc(nameOf(m.v))}${m.v.h ? ' (hidden)' : ''}</span><b>${hpText(m.v)}</b>`, onclick: () => { if (picked.has(m.id)) picked.delete(m.id); else picked.add(m.id); drawer.redraw(); } });
        const el = h('div', { class: `line fighter${f.current?.id === m.id ? ' now' : ''}${picked.has(m.id) ? ' picked' : ''}${on ? '' : ' out'}`, 'data-id': m.id });
        // Only whoever runs the fight rearranges it, and only those in it have a place. With one in it there is nothing to rearrange.
        if (!gm || !on || f.order.length < 2) { el.append(ini, who, btn('', () => board.focusMini(m.id), { icon: 'eye', title: `Show ${nameOf(m.v)}` })); return el; }
        const at = f.order.indexOf(m), armed = moving === m.id;
        const grip = h('button', { type: 'button', class: `grip${armed ? ' on' : ''}`, html: GRIP, title: `Move ${nameOf(m.v)} in the order`, 'aria-label': `Move ${nameOf(m.v)} in the order: drag, or tap for Move up and Move down`, 'aria-pressed': String(armed), onclick: () => { moving = armed ? null : m.id; drawer.redraw(); } });
        dragHandle(grip, el, () => [...body.querySelectorAll<HTMLElement>('.fighter:not(.out)')], body, {
          start: () => { held = [...body.childNodes]; },
          end: (to) => { held = null; if (to !== null && s.full()) board.commit(moveInOrder(store, m.id, to)); drawer.redraw(true); }, // at once: the finger is only just up, and this is what it did
        });
        // Tapped, the grip trades the number and the eye for the two steps: the row never grows.
        if (armed) el.append(grip, who, btn('', () => moveTo(m.id, at - 1), { icon: 'up', cls: 'step', title: 'Move up', disabled: at === 0 }), btn('', () => moveTo(m.id, at + 1), { icon: 'down', cls: 'step', title: 'Move down', disabled: at === f.order.length - 1 }));
        else el.append(grip, ini, who, btn('', () => board.focusMini(m.id), { icon: 'eye', title: `Show ${nameOf(m.v)}` }));
        return el;
      };
      for (const o of f.order) body.append(row(o, true));
      if (out.length && f.order.length) body.append(h('p', { class: 'hint', text: 'Not in the fight — give a number to add one' }));
      for (const m of out) body.append(row(m, false));
      if (picked.size) body.append(h('div', { class: 'chips big sticky' },
        btn(`Damage or heal ${picked.size}`, () => drawer.open('hp', keypadSheet(ctx, () => [...picked], () => drawer.open('fight', self))), { icon: 'heart', cls: 'primary' }),
        btn('Clear', () => { picked.clear(); drawer.redraw(); }),
      ));
      void notice;
    },
  };
  return self;
}

/** The turn strip: who is up, and Next within reach. Only there during a fight. */
export function mountTurn(root: HTMLElement, { s }: Ctx, onRound: (round: number) => void = () => {}): { render(): void; el: HTMLElement } {
  const who = h('button', { type: 'button', class: 'who' }), next = h('button', { type: 'button', class: 'next', title: 'Next turn', 'aria-label': 'Next turn', html: ico('next'), onclick: () => s.next() });
  const el = h('div', { class: 'turn', hidden: true }, who, next);
  root.append(el);
  let round = 0, drawn = '';
  /** A figure's face in the strip: its picture, ringed in its colour. */
  const faceOf = (v: MiniVal, cls: string) => `<i class="${cls}" style="--c:${esc(v.c)};${thumb(`m_${v.k}`) ?? ''}">${thumb(`m_${v.k}`) ? '' : esc(MINIS[v.k]?.icon ?? '')}</i>`;
  return {
    el,
    render() {
      const f = s.fight();
      el.hidden = !f.current;
      // A new round (or the first) is said across the table for a moment.
      if (f.round !== round) { if (f.round > round && f.current) onRound(f.round); round = f.round; }
      if (!f.current) return;
      const i = f.order.indexOf(f.current), after = f.order[(i + 1) % f.order.length];
      // Who acts now, large with hit points; then the faces of who comes next.
      const coming = Array.from({ length: Math.min(2, f.order.length - 1) }, (_, k) => f.order[(i + 1 + k) % f.order.length]);
      const html = `${faceOf(f.current.v, 'face')}<span><b>${esc(nameOf(f.current.v))}</b><small>Round ${f.round}${hpText(f.current.v) !== '–' ? ` · ${hpText(f.current.v)} HP` : ''}${after && after !== f.current ? ` · then ${esc(nameOf(after.v))}` : ''}</small></span>${coming.map((o) => faceOf(o.v, 'face next-up')).join('')}`;
      if (html !== drawn) { drawn = html; who.innerHTML = html; }
      who.onclick = () => { s.board.focusMini(f.current!.id); if (s.board.tool === 'move') s.board.select(f.current!.id); };
      next.hidden = !f.mayAdvance;
    },
  };
}

/** Menu → View: how this device looks at the table (the floors shown, the players' sight), and a picture of it. */
export function viewSection(ctx: Ctx): Node[] {
  const { s, drawer } = ctx, c = s.cutState();
  return [
    h('p', { class: 'hint', text: 'Floors — hide what is above, to look inside buildings' }),
    h('div', { class: 'chips' },
      btn('', () => { s.cut('down'); drawer.redraw(); }, { icon: 'down', title: 'Hide upper floors' }),
      btn(`${c.auto ? 'Auto · ' : ''}${c.level === Infinity ? 'All floors' : `Up to ${c.level}`}`, () => { s.cut('auto'); drawer.redraw(); }, { on: c.auto, title: 'Follow the selected figure' }),
      btn('', () => { s.cut('up'); drawer.redraw(); }, { icon: 'up', title: 'Show more floors' }),
    ),
    h('div', { class: 'chips' },
      s.full() && btn(`Line of sight: ${s.los() ? 'on' : 'off'}`, () => { s.setLos(!s.los()); }, { icon: s.los() ? 'eye' : 'eyeoff', on: s.los(), title: 'Players see only what their figures can' }),
      btn('Photo', () => openPhoto(ctx), { icon: 'camera', title: 'Hide everything but the table and take a picture of it' }),
    ),
  ];
}

/** More, for a selected mini: everything about it that is not hit points. */
export function miniMoreSheet({ s, drawer, notice }: Ctx): DrawerOpts {
  const FLY = [0, 1, 2, 3, 5, 8], SIZE: Record<number, number> = { 1: 1.5, 1.5: 2, 2: 0.7 };
  return {
    title: 'Figure', stay: true,
    render(body) {
      const v = s.sel();
      if (!v) return drawer.close();
      const mine = s.mine(v), gm = s.full();
      const name = h('input', { maxlength: 20, placeholder: 'Name', 'aria-label': 'Name', enterkeyhint: 'done', value: v.n, disabled: !mine, onchange: () => s.patch({ n: name.value.trim().slice(0, 20) }) });
      const num = (label: string, key: 'mhp' | 'ini', lo: number, hi: number) => {
        const i = h('input', { type: 'number', inputmode: 'numeric', placeholder: '–', 'aria-label': label, value: v[key] ?? '', disabled: !mine,
          onchange: () => { const n = Math.round(+i.value), val = i.value.trim() === '' || !Number.isFinite(n) ? undefined : Math.max(lo, Math.min(hi, n)); s.setOpt(key, val); if (key === 'mhp' && val !== undefined && s.sel()?.hp === undefined) s.patch({ hp: val }); } });
        return h('label', { class: 'field' }, h('span', { text: label }), i);
      };
      body.append(name, h('div', { class: 'fields' }, num('Max HP', 'mhp', 1, 9999), num('Initiative', 'ini', -99, 999)));
      // Free stat lines ("AC 15"): its owner's to write; anyone else sees them when there are any.
      const stats = ['AC 15', 'Speed 30', 'Stat', 'Stat'].map((hint, i) => h('input', { class: 'st', maxlength: 14, placeholder: hint, 'aria-label': `Stat ${i + 1}`, autocomplete: 'off', value: v.st?.[i] ?? '', disabled: !mine, onchange: () => s.setStats(stats.map((x) => x.value)) }));
      if (mine || v.st?.some(Boolean)) body.append(h('div', { class: 'fields' }, ...stats));
      if (!mine) return;
      if (gm) {
        const owner = h('select', { 'aria-label': 'Who may move it', onchange: () => s.setOpt('o', owner.value) });
        const opts: [string, string][] = [['', 'Moved by: GM only'], ['*', 'Moved by: everyone'], ...s.people().map((p): [string, string] => [p.id, `Moved by: ${p.name}${p.id === s.meId ? ' (me)' : ''}`])];
        if (v.o && !opts.some(([k]) => k === v.o)) opts.push([v.o, 'Moved by: someone away']);
        owner.innerHTML = opts.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('');
        owner.value = v.o ?? '';
        body.append(owner);
      }
      body.append(h('div', { class: 'chips' },
        btn('Turn', () => s.patch({ r: ((s.sel()?.r ?? 0) + 1) % 8 }), { icon: 'turn' }),
        btn(`Size ${v.s ?? 1}`, () => s.patch({ s: SIZE[s.sel()?.s ?? 1] ?? 1 }), { icon: 'grow' }),
        btn(`Flying ${v.e || 0}`, () => s.patch({ e: FLY[(FLY.indexOf(s.sel()?.e ?? 0) + 1) % FLY.length] }), { icon: 'wing' }),
        btn(v.d ? 'Stand up' : 'Knock down', () => s.patch({ d: !s.sel()?.d }), { on: !!v.d }),
        gm && btn('Delete', () => { s.removeSel(); drawer.close(); notice.say('Removed. Undo brings it back.'); }, { icon: 'trash' }),
      ));
      body.append(h('div', { class: 'swatches' }, ...PLAYER_COLORS.map((c) => h('button', { type: 'button', class: c === v.c ? 'on' : '', style: `--c:${c}`, 'aria-label': `Colour ${c}`, onclick: () => s.patch({ c }) }))));
      body.append(h('p', { class: 'hint', text: s.board.movesOf(s.board.selected).length ? 'Emote, play one of its moves, shoot (then tap a target) or shove (then tap which way)' : 'Emote, shoot (then tap a target) or shove (then tap which way)' }));
      body.append(h('div', { class: 'chips' },
        ...Object.entries(EMOTES).map(([kind, icon]) => btn(icon, () => s.emote(kind), { title: kind, cls: 'chip' })),
        // What this figure's own model can do besides (its moves, by name): anyone who may emote with it may play them.
        ...s.board.movesOf(s.board.selected).map((name) => btn(name, () => s.emote(name), { title: `Play “${name}”`, cls: 'chip' })),
        ...Object.entries(SHOTS).map(([kind, k]) => btn(k.icon, () => { s.aim(kind); drawer.close(); }, { title: k.name, cls: 'chip' })),
        btn('💨', () => { if (s.board.aimShove(s.board.selected)) { drawer.close(); notice.say('Tap which way to shove.'); } }, { title: 'Shove', cls: 'chip' }),
      ));
    },
  };
}

/** Menu → This scene (the GM's): the soundboard, the soundscape, the sky and the world around the table, one tap each. */
/**
 * The sun, moved during play: round the table, how high, how strong. Half height and it stays up,
 * so the shadows can be watched swinging (two fingers still turn the camera). Writes `at:sun` for
 * everyone at most every 250 ms while a dial is dragged; "Follow the sky" hands it back.
 */
export function sunSheet({ s, notice }: Ctx): DrawerOpts {
  let wait: ReturnType<typeof setTimeout> | null = null, next: SunSet | null = null;
  const flush = () => { if (wait) clearTimeout(wait); wait = null; s.setSun(next); };
  const put = (v: SunSet) => { next = v; if (!wait) wait = setTimeout(flush, 250); };
  return {
    title: 'Sun', height: 'half', stay: true,
    closed: () => { if (wait) flush(); },
    render(body) {
      const set = s.sun(), now = s.sunNow();
      const own = () => (next ? next.r !== undefined : set?.r !== undefined);
      // (A dial under a finger keeps the drawer from being redrawn: what says whose sun it is follows the dials itself.)
      const follow = btn('Follow the sky', () => { next = null; flush(); paint(false); notice.say('The sun follows the sky again.'); }, { icon: 'sun', on: !set, title: 'Put the sun back where the sky or the world round the table has it' });
      const hint = h('p', { class: 'hint' });
      const paint = (moved: boolean) => {
        follow.classList.toggle('on', !moved);
        follow.setAttribute('aria-pressed', String(!moved));
        hint.textContent = own() ? 'Everyone sees the sun where you put it. Low for long shadows, high for short ones.' : 'The sun stands where the sky has it. Move a dial to put it somewhere else for everyone.';
      };
      const dial = (label: string, min: number, max: number, value: number, fmt: (v: number) => string, patch: (v: number) => SunSet) => {
        const input = h('input', { type: 'range', min, max, step: 1, value, 'aria-label': label }), out = h('output', { text: fmt(value) });
        input.oninput = () => { out.textContent = fmt(+input.value); put(patch(+input.value)); paint(true); };
        input.onchange = () => { put(patch(+input.value)); flush(); };
        return h('label', { class: 'slider sunDial' }, h('span', { text: label }), input, out);
      };
      // Turning one dial pins the other where it showed: direction is one thing (round and height together).
      const cur = () => ({ ...now, ...next });
      body.append(
        dial('Round', 0, 359, now.r, (v) => `${v}°`, (v) => ({ ...cur(), r: v })),
        dial('Height', SUN_UP[0], SUN_UP[1], Math.max(SUN_UP[0], now.u), (v) => `${v}°`, (v) => ({ ...cur(), u: v })),
        dial('Strength', SUN_I[0], SUN_I[1], now.i, (v) => `${v}%`, (v) => (own() ? { ...cur(), i: v } : { i: v })),
        h('div', { class: 'chips' }, follow),
        hint,
      );
      paint(!!set);
    },
  };
}

/**
 * How far off the world round the table is: one dial, Near to Far, for everyone on this board.
 * Like the Sun, half height and it stays up, so the table can be watched while it moves.
 */
export function reachSheet({ s, notice }: Ctx): DrawerOpts {
  let wait: ReturnType<typeof setTimeout> | null = null, next: number | null = null;
  const flush = () => { if (wait) clearTimeout(wait); wait = null; s.setReach(next); };
  const put = (v: number) => { next = v; if (!wait) wait = setTimeout(flush, 250); };
  return {
    title: 'World distance', height: 'half', stay: true,
    closed: () => { if (wait) flush(); },
    render(body) {
      const v = s.reach(), fmt = (n: number) => `${(n / 100).toFixed(n % 10 ? 2 : 1)}×`;
      const input = h('input', { type: 'range', min: REACH[0], max: REACH[1], step: 5, value: v, 'aria-label': 'World distance' }), out = h('output', { text: fmt(v) });
      const reset = btn('As the photo has it', () => { next = null; flush(); input.value = '100'; out.textContent = fmt(100); paint(100); notice.say('The world is back where the photo has it.'); }, { icon: 'sun', title: 'Put the world back at the distance its panorama has' });
      const paint = (n: number) => { reset.classList.toggle('on', n === 100); reset.setAttribute('aria-pressed', String(n === 100)); };
      input.oninput = () => { out.textContent = fmt(+input.value); put(+input.value); paint(+input.value); };
      input.onchange = () => { put(+input.value); flush(); };
      body.append(
        h('label', { class: 'slider sunDial' }, h('span', { text: 'Distance' }), input, out),
        h('div', { class: 'chips' }, reset),
        h('p', { class: 'hint', text: 'Near: the photo\'s land crowds round the table and looms large. Far: it spreads out and the table is small in a wide land. Everyone on this board sees it.' }),
      );
      paint(v);
    },
  };
}

export function sceneSection(ctx: Ctx, make?: () => void): Node[] {
  const { s } = ctx;
  const SKY: [Sky, string][] = [['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']];
  const sfx = h('div', { class: 'chips' });
  renderSoundboard(sfx, s.tableSounds, s.full());
  const scapes: Record<string, string> = { ...SOUNDSCAPES, ...Object.fromEntries(Object.entries(s.gameTheme()?.sounds?.scapes ?? {}).map(([id, r]) => [id, r.name])), ...s.tableSounds.scapeNames() };
  const amb = atmo(s.store, 'amb', 'off'), sky = atmo<Sky>(s.store, 'sky', 'day'), world = s.worldNow();
  return [
    sfx,
    h('p', { class: 'hint', text: 'Soundscape' }),
    h('div', { class: 'chips' }, ...Object.entries(scapes).map(([id, label]) => btn(String(label).replace(/^[^\p{L}\p{N}]+/u, ''), () => setAtmo(s.store, 'amb', id), { on: id === amb, cls: 'chip' }))),
    h('p', { class: 'hint', text: 'Around the table' }),
    panoStrip(s, world, (id) => s.setWorld(id), { make }),
    // A panorama brings its own light; the bare table's is one of three skies.
    world === TABLE && h('p', { class: 'hint', text: 'Sky' }),
    world === TABLE && h('div', { class: 'chips' }, ...SKY.map(([id, label]) => btn(label, () => setAtmo(s.store, 'sky', id), { on: id === sky, cls: 'chip' }))),
    h('div', { class: 'chips' },
      btn(s.sun() ? 'Sun: moved' : 'Sun', () => ctx.drawer.open('sun', sunSheet(ctx)), { icon: 'sun', on: !!s.sun(), title: 'Move the sun: where shadows fall, and how bright it is' }),
      // (The bare table has no world to bring nearer.)
      world !== TABLE && btn(s.reach() === 100 ? 'World distance' : `World distance: ${(s.reach() / 100).toFixed(s.reach() % 10 ? 2 : 1)}×`, () => ctx.drawer.open('reach', reachSheet(ctx)), { icon: 'map', on: s.reach() !== 100, title: 'Bring the world round the table nearer, or push it away' }),
    ),
  ].filter((n): n is HTMLElement => !!n);
}
