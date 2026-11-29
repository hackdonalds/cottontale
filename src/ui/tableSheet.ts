// Menu: the one slot for everything that is not a tool. One list, in a full-height drawer, where
// each feature has a single home: this scene (sound, sky, a new scene), the view (floors, line of
// sight, a photo), people and inviting, boards, the Prep pages (theme, sound, pieces, rules), this
// device's settings, and saving or leaving. Nothing here is also somewhere else.

import { buzz, canBuzz, hapticsOn, setHaptics } from '../haptics';
import { qrCanvas, screenChips, screenSection } from './display';
import { btn, h } from './dom';
import { sceneSheet, type Ctx } from './buildSheets';
import { sceneSection, viewSection } from './playSheets';
import { MAKE_PAGE } from './skyPage';
import type { DrawerOpts } from './drawer';
import { prepPages, type Prep } from './prep';
import { tableSearch } from './tableSearch';

/** `dock` runs what a slot of the dock does, by its id (ui/dock.ts): the search reaches them all. */
export function tableSheet(ctx: Ctx, prep: () => Prep | undefined, dock: (slot: string) => void): DrawerOpts {
  const { s, drawer, notice } = ctx;
  let asking = '', inviting = false;
  const search = tableSearch(ctx, prep, dock);
  return {
    title: 'Menu', height: 'full',
    render(body) {
      const full = s.full(), gm = s.amGM();
      const head = (t: string) => h('h3', { text: t });
      const share = async () => {
        try { if (navigator.share) await navigator.share({ title: 'Cottontale', text: 'Join my table!', url: s.invite }); else { await navigator.clipboard.writeText(s.invite); notice.say('Invite link copied. Anyone with it can join.'); } }
        catch { notice.say('Could not share the link. It is in the address bar.'); }
      };
      // This scene: the GM's sound and sky, and a whole new scene for whoever builds
      if (full || s.build()) {
        body.append(head('This scene'));
        if (full) body.append(...sceneSection(ctx, prep() && (() => { drawer.close(); prep()!.open(MAKE_PAGE, () => {}); })));
        body.append(h('div', { class: 'chips' },
          btn('New scene', () => drawer.open('scene', sceneSheet(ctx)), { icon: 'spark', title: 'Generate a scene, or start from the starter scene' }),
          full && btn('Clear this board', () => { s.clearBoard(); drawer.close(); }, { icon: 'trash', title: 'Take everything off this board (Undo brings it back)' }),
        ));
      }
      body.append(head('View'), ...viewSection(ctx));
      // People
      const gms = s.gmIds();
      body.append(head('People'),
        h('div', { class: 'chips' }, ...s.people().map((p) => h('span', { class: 'person', style: `--c:${p.color}`, text: `${p.name}${gms.includes(p.id) ? ' · GM' : ''}${p.id === s.meId ? ' (you)' : ''}` })), ...screenChips(s)),
        h('div', { class: 'chips' },
          btn('Invite someone', () => void share(), { icon: 'link', cls: 'primary' }),
          btn('QR code', () => { inviting = !inviting; drawer.redraw(); }, { icon: 'eye', on: inviting, title: 'Show a code a phone can scan to join' }),
          btn(gm ? 'Stop being the GM' : 'Become the GM', () => { s.setGM(!gm); }, { icon: 'crown', on: gm }),
          gm && btn(`Everyone can build: ${s.free() ? 'on' : 'off'}`, () => s.setFree(!s.free()), { icon: 'cube', on: s.free(), title: 'Let the players build too. Fog, hidden things and other figures stay yours' }),
        ),
        ...(inviting ? [h('div', { class: 'screenlink' },
          qrCanvas(s.invite, 'QR code of the invite link') ?? h('p', { class: 'hint', text: 'This link is too long for a code. Use Invite someone instead.' }),
          h('p', { class: 'hint', text: 'Point a phone camera at this to join the table.' }),
        )] : []),
        ...screenSection({ s, drawer, notice }),
        h('p', { class: 'hint', text: !gms.length ? 'Nobody is the GM, so everyone can build. Become the GM to keep the table yours.'
          : s.free() ? 'Everyone can build. The GM alone hides things, lifts the fog and moves every figure; players move their own.'
            : 'The GM builds, hides things and moves every figure. Players move their own.' }),
      );
      if (gm) body.append(h('p', { class: 'hint', text: 'A player picks a character from the figures set to “Moved by: everyone” (select a figure, then More).' }));
      // Boards
      const active = s.activeBoard(), here = s.here();
      body.append(head('Boards'));
      for (const b of s.boardList()) {
        const name = h('input', { maxlength: 24, 'aria-label': 'Board name', value: b.n, disabled: !full || !b.id, onchange: () => s.renameBoard(b.id, name.value) });
        body.append(h('div', { class: `line${b.id === here ? ' now' : ''}` }, name,
          b.id === active ? h('small', { text: 'players here' }) : null,
          full && b.id !== here && btn('', () => s.lookAtBoard(b.id), { icon: 'eye', title: 'Look at it yourself (players stay where they are)' }),
          full && b.id !== active && btn('', () => s.bringEveryone(b.id), { icon: 'play', title: 'Bring everyone here' }),
          full && !!b.id && btn('', () => { asking = asking === b.id ? '' : b.id; drawer.redraw(); }, { icon: 'trash', title: 'Delete this board', on: asking === b.id }),
        ));
        // The first board's id is '', as is "nobody asked": it can never be deleted, so it never asks.
        if (b.id && asking === b.id) body.append(h('div', { class: 'chips' }, btn(`Delete “${b.n}” and everything on it`, () => { asking = ''; s.deleteBoard(b.id); }, { cls: 'hurt' }), btn('Keep it', () => { asking = ''; drawer.redraw(); })));
      }
      if (full) body.append(h('div', { class: 'chips' }, btn('New board', () => s.newBoard(false), { icon: 'map' }), btn('Copy this one', () => s.newBoard(true), { icon: 'copy' })));
      // The Prep pages: theme, sound, pieces, rules
      const pr = prep();
      if (pr && full) {
        body.append(head('Prepare'));
        for (const p of prepPages()) if (p.listed !== false) body.append(h('button', { type: 'button', class: 'rowlink', html: `<svg><use href="#i-${p.icon}"/></svg><span><b>${p.title}</b><small>${p.hint ?? ''}</small></span>`, onclick: () => { drawer.close(); pr.open(p.id); } }));
      }
      // This device
      body.append(head('This device'), h('div', { class: 'chips' },
        btn(`Sound: ${s.sound.enabled ? 'on' : 'off'}`, () => { s.setSound(!s.sound.enabled); }, { icon: s.sound.enabled ? 'sound' : 'mute', on: s.sound.enabled }),
        canBuzz() && btn(`Vibration: ${hapticsOn() ? 'on' : 'off'}`, () => { setHaptics(!hapticsOn()); buzz(20); drawer.redraw(); }, { icon: 'buzz', on: hapticsOn() }),
        btn(`Ambient motion: ${s.local.ambient ? 'on' : 'off'}`, () => s.setLocal('ambient', !s.local.ambient), { icon: 'tree', on: s.local.ambient }),
        btn(`Follow turns: ${s.local.follow ? 'on' : 'off'}`, () => s.setLocal('follow', !s.local.follow), { icon: 'next', on: s.local.follow }),
      ));
      // Two tiers of detail (board.ts, Tier): what this phone draws, and what it lets go of to keep up.
      const fast = s.local.tier === 'fast', tier = (t: 'fast' | 'performant') => { s.setTier(t); drawer.redraw(); };
      body.append(h('div', { class: 'chips', role: 'group', 'aria-label': 'Performance' },
        btn('Performant', () => tier('performant'), { icon: 'spark', on: !fast, title: 'The finished look, soft shadows, full resolution, figures that idle' }),
        btn('Fast', () => tier('fast'), { icon: 'next', on: fast, title: 'Plain picture, lower resolution, hard shadows, figures hold still between moves' }),
      ), h('p', { class: 'hint', text: fast
        ? 'Fast: a plain picture at a lower resolution, hard-edged shadows, slower water, and figures that hold still between their moves. For phones that run hot or slow.'
        : 'Performant: the finished look, soft shadows, full resolution, and figures that idle while they wait. Switch to Fast if the table stutters.' }));
      // The whole table
      const file = h('input', { type: 'file', accept: 'application/json', hidden: true, onchange: () => { const f = file.files?.[0]; if (f) void f.text().then((t) => { if (s.importTable(t)) notice.say('Table loaded.'); }); file.value = ''; } });
      const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(s.exportTable()); a.download = 'cottontale-table.json'; a.click(); URL.revokeObjectURL(a.href); };
      body.append(head('Save and load'), file, h('div', { class: 'chips' },
        btn('Save to a file', save, { icon: 'save' }),
        full && btn('Load a file', () => file.click(), { icon: 'open' }),
        btn('Leave', () => void s.leave(), { icon: 'door' }),
      ));
      body.append(head('Help'), h('p', { class: 'hint', html: 'One finger: the tool in hand, or look around. Two fingers: pan, pinch to zoom, twist to turn.<br>The dock: the other mode first, then the tools of this one, then this Menu.<br>In Build, tap a piece to move, turn, copy or delete it; Select drags over many. Place puts a piece in hand, Land shapes the ground, Erase takes away all but the land. Done puts a tool down.<br>Press and hold the table to ping. Dice: pick them up, drag on the table, let go.' }));
      // One search over all of it, and over what has no row here: it goes on top, and takes the sections' place while something is typed.
      search.mount(body, { invite: () => void share(), save, load: () => file.click() });
    },
  };
}
