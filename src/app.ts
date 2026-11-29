// The chrome: a session
// (src/session.ts) with the dock, drawers, notices and pages of src/ui on top. This file only
// wires them together; what each part does lives in its own module.

import './ui/shell.css';
import { EMOTES } from './board';
import { BLOCKS, MINIS, PROPS } from './catalog';
import * as registry from './registry';
import { kitLoading } from './kit';
import { ls, startSession, type Session } from './session';
import { armKey, watchLibrary, type Ctx } from './ui/buildSheets';
import { showDisplay } from './ui/display';
import { mountDock, type Dock } from './ui/dock';
import { mountDrawer } from './ui/drawer';
import { thumb } from './ui/face';
import { mountHotbar, type Hotbar } from './ui/hotbar';
import { mountFirstRun, type FirstRun } from './ui/firstRun';
import { mountFloaters } from './ui/floaters';
import { registerImportPage } from './ui/importPage';
import { mountNotice } from './ui/notice';
import { mountPortrait, type Portrait } from './ui/portrait';
import { registerPacksPage } from './ui/packsPage';
import { Log, mountTurn } from './ui/playSheets';
import { initPrep, registerPrepPage, type Prep } from './ui/prep';
import { registerBuiltinPrepPages } from './ui/prepPages';
import { mountSystem, renderSystemPicker, setPickerNote, setScriptRunner } from './ui/sheet';
import { initSheets } from './ui/sheets';
import { registerSoundPage } from './ui/soundPage';
import { initThemeEditor } from './ui/themeEditor';
import { panoStrip, registerSkyPages } from './ui/skyPage';

/** `started`: the table was started from the lobby, not joined: if it turns out to be new, this device is its GM. `display`: this device is a table screen. */
export async function play(name: string, code: string, relays: string[], color: string, { started = false, display = false } = {}): Promise<void> {
  if (display) return showDisplay(code, relays); // a table screen has no chrome to wire up (src/ui/display.ts)
  // The page brings the few things this chrome does not build itself (index.html): the character sheet, the rules picker, the roll toast and the full-screen pages.
  const hud = document.getElementById('hud')!;
  hud.hidden = false;
  hud.style.setProperty('--dock', '52px');
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const notice = mountNotice(root);
  const floaters = mountFloaters(root, (id) => session.board.spotOf(id));
  const log = new Log();
  let dock: Dock | undefined, hotbar: Hotbar | undefined, portrait: Portrait | undefined, prep: Prep | undefined, turn: ReturnType<typeof mountTurn> | undefined, first: FirstRun | undefined;
  const plain = (html: string) => html.replace(/<[^>]+>/g, '');
  // The session starts telling us things before the chrome below exists: until then there is nothing to draw.
  let ready = false;
  const redraw = () => { if (!ready) return; dock?.render(); hotbar?.render(); portrait?.render(); turn?.render(); drawer.redraw(); inset(); first?.update(); };
  let toastTimer: ReturnType<typeof setTimeout>;
  const session: Session = await startSession({
    canvas: document.getElementById('c') as HTMLCanvasElement, name, code, relays, color,
    hooks: {
      notice: (text, who) => notice.say(text, undefined, who),
      log: (html, mine) => log.add(html, mine),
      rolled: (shown, by) => {
        const t = document.getElementById('toast')!;
        t.innerHTML = `<big>${shown}</big>${by}`;
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
      },
      changed: () => {
        if (!ready) return;
        document.body.classList.toggle('player', !session.full());
        document.body.classList.toggle('gm', session.amGM());
        prep?.refresh();
        syncScripts();
        redraw();
      },
      grabbed: () => { if (ready) { drawer.close(); openLegacy(null); } },
      hit: (id, by) => { if (ready) floaters.hit(id, by); },
      entered: (name) => { if (ready) floaters.title(name); },
    },
  });
  const s = session;
  const drawer = mountDrawer(root, () => { if (drawer.id) openLegacy(null, false); dock?.render(); hotbar?.render(); portrait?.render(); inset(); });
  const ctx: Ctx = { s, drawer, notice };
  log.onChange = () => { if (drawer.id === 'dice') drawer.redraw(); dock?.render(); };

  /** The sheets the page brings (the character sheet, the rules picker): one at a time, and never with a drawer. */
  function openLegacy(id: string | null, closeDrawer = true): void {
    if (id && closeDrawer) drawer.close();
    for (const el of document.querySelectorAll<HTMLElement>('#hud .sheet')) el.classList.toggle('closed', el.id !== id);
  }
  for (const b of document.querySelectorAll<HTMLElement>('#hud [data-close]')) b.onclick = () => openLegacy(null);
  s.attachRules(mountSystem({
    store: s.store, net: s.net, board: s.board, me: s.meId, pk: s.me, here: s.here, say: (html, mine) => log.add(html, mine), send: s.send, openSheet: (id) => openLegacy(id),
    hold: s.hold, secret: s.secretRoll,
  }));
  // Scripts a game system brings (src/script.ts): fetched only where the table's system has some and this device would referee.
  let scripts: Promise<typeof import('./script')> | undefined;
  function syncScripts(): void {
    if (!scripts && !(s.system()?.scripts && s.referee())) return;
    void (scripts ??= import('./script')).then((m) => m.syncScripts({ system: () => s.system(), referee: s.referee, say: (html) => log.add(html), setRunner: setScriptRunner, setNote: setPickerNote, redraw: () => { prep?.refresh(); s.touch(); } }));
  }

  // Prep's pages are the Table slot's "Prepare" list: theme, sound, the GM's own pieces, rules.
  registerBuiltinPrepPages();
  registerPrepPage({ id: 'rules', title: 'Rules', icon: 'list', order: 40, hint: 'The game system and its character sheets', now: () => s.system()?.name ?? '', render: renderSystemPicker, update: renderSystemPicker });
  prep = initPrep({
    store: s.store, full: s.full, say: (html) => notice.say(plain(html)), themes: s.themesOffered, theme: s.gameTheme, pickTheme: s.pickTheme, blobs: s.blobs, me: s.meId, playerName: name,
    // Straight from an import to the table: the page closes, and the new piece is in hand.
    place: (group, id) => {
      if (!s.full() || !registry.known[group === 'minis' ? 'mini' : 'prop'](id)) return;
      prep!.close();
      s.setMode('build');
      armKey(s, `${group === 'minis' ? 'm' : 'p'}_${id}`);
    },
  });
  registerSoundPage(s.tableSounds, { store: s.store, full: s.full, emotes: Object.keys(EMOTES), soundOn: () => s.setSound(true) });
  const themeEd = initThemeEditor({ scapes: () => s.tableSounds.scapeNames(), store: s.store, board: s.board, known: s.known, me: s.meId, color: () => color, full: s.full, ls, themes: s.themesOffered, pickTheme: s.pickTheme, thumb, worlds: (now, pick) => panoStrip(s, now, pick), lookAround: () => s.setTool('move'), open: (page) => prep!.open(page) });
  registerImportPage(); registerPacksPage(); registerSkyPages(s, notice);
  s.packs.onPacks(() => { if (drawer.id === 'pieces') drawer.redraw(); }); // a piece's picture arrived
  watchLibrary(drawer);
  void s.loaded.then(() => prep?.refresh());
  initSheets();

  turn = mountTurn(root, ctx, (round) => floaters.title(`Round ${round}`, round === 1 ? 'The fight begins' : undefined));
  portrait = mountPortrait(root, ctx);
  dock = mountDock(root, ctx, log, () => prep, () => !s.full() && !s.display && s.myMinis().length > 0);
  hotbar = mountHotbar(root, ctx);
  /** Tell the board how much of the canvas the chrome covers, so "the middle of the table" is the middle of what can be seen. */
  function inset(): void {
    if (!dock || prep?.isOpen || document.body.classList.contains('photo')) return; // a page has the screen, and the dock is not laid out: the theme editor says what its panel covers (ui/themeEditor.ts); photo mode hides the chrome, which then covers nothing
    const r = dock.el.getBoundingClientRect(), side = r.height > r.width, d = drawer.id ? drawer.el.getBoundingClientRect() : null;
    if (side) s.board.setInset(0, Math.round(innerWidth - (d ? Math.min(d.left, r.left) : r.left)));
    else s.board.setInset(Math.round(innerHeight - (d && drawer.el.dataset.h !== 'full' ? d.top : r.top)), 0);
  }
  addEventListener('resize', () => setTimeout(inset));
  // The one pair of keys everyone reaches for at a keyboard. (Escape closes a drawer or a page; there are no other shortcuts: every action has a place on screen.)
  addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    e.preventDefault();
    s.undo(k === 'y' || e.shiftKey);
  });
  // Back from a page, the dock is on the table again (the theme editor lets go of its own inset as it leaves: after that).
  new MutationObserver(() => setTimeout(inset)).observe(document.getElementById('prepPages')!, { attributes: true, attributeFilter: ['hidden'] });
  first = mountFirstRun(ctx);
  if (started) void s.claimNew();
  ready = true;
  s.touch();
  redraw();
  Object.assign(window, { __ct: { store: s.store, net: s.net, board: s.board, sound: s.sound, session: s, blobs: s.blobs, packs: s.packs, sounds: s.tableSounds, registry, catalog: { BLOCKS, PROPS, MINIS }, ui: { prep, drawer, log, notice }, themeEd, kitLoading } });
}
