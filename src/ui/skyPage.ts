// The world round the table, in the chrome: a strip of panorama cards (Menu → This scene, the
// theme editor), Prep → Around the table (all of them; the table's own can be changed or let go),
// and the make-your-own page. That page leaves the table showing (`see`) and shows the panorama on
// it as it is shaped, on this device only (`session.previewWorld`), until it is saved for the table.
//
// A 360° photo (twice as wide as it is high) is taken as it is. Any other photo is wrapped round:
// copies side by side, every other one mirrored so they meet, its top edge drawn on up into the sky
// and its bottom edge down into the ground. Everything else (turn, how wide its ground spreads,
// brightness, the light, where the sun is) is a dial, and can be changed later without the picture.
import './skyPage.css';
import { PANO_BYTES, PANO_FORMAT, PANO_W, TABLE, THUMB_BYTES, THUMB_W, TILE_BYTES, TILE_W, groundTile, isEquirect, measure, ownPanoId, sunAngles, sunFromAngles, tileAzimuth, wrapLayout, type PanoLight, type Panorama } from '../panorama';
import type { Session } from '../session';
import { btn, h } from './dom';
import type { Notice } from './notice';
import { registerPrepPage, type PrepCtx } from './prep';

export const SKIES_PAGE = 'skies', MAKE_PAGE = 'skyMake';
const LIGHT_LABEL: Record<PanoLight, string> = { day: 'Day', dusk: 'Dusk', night: 'Night' };
/** The most pixels a photo may have before it is refused (it is read whole into memory first). */
const MAX_PIXELS = 60e6;

/** One card: the picture (or its colours, until it has come), and its name. */
function card(s: Session, p: Panorama | null, on: boolean, pick: () => void): HTMLButtonElement {
  const pic = h('i');
  if (p) {
    const url = s.skies.thumb(p);
    pic.style.background = `${url ? `url("${url}") center / cover no-repeat, ` : ''}linear-gradient(${p.sky}, ${p.horizon} 50%, ${p.ground})`;
  } else pic.className = 'wood';
  const b = h('button', { type: 'button', class: `pano${on ? ' on' : ''}`, 'aria-pressed': String(on), 'data-pano': p?.id ?? TABLE, title: p?.credit ? `${p.name} · ${p.credit}` : undefined, onclick: pick },
    pic, h('span', { text: p?.name ?? 'Bare table' }));
  return b;
}

/** A row of every world this table can stand in, the one showing lit: what the Menu and the theme editor offer. */
export function panoStrip(s: Session, current: string, pick: (id: string) => void, more?: { make?: () => void }): HTMLElement {
  const row = h('div', { class: 'panos', role: 'group', 'aria-label': 'Around the table' });
  for (const p of s.skies.all()) row.append(card(s, p, p.id === current, () => pick(p.id)));
  row.append(card(s, null, current === TABLE, () => pick(TABLE)));
  if (more?.make) row.append(h('button', { type: 'button', class: 'pano make', onclick: more.make, 'data-pano': 'make' }, h('i', { text: '+' }), h('span', { text: 'Your own' })));
  return row;
}

// ---- making one -----------------------------------------------------------------------------

interface Making {
  /** The photo, for a picture still to be made (null when changing one the table already has). */
  photo: ImageBitmap | null;
  equi: boolean;
  /** Where the photo's horizon is (0 its top .. 1 its bottom), and how much of the height it takes: for a wrapped photo. */
  horizon: number;
  cover: number;
  canvas: HTMLCanvasElement | null;
  /** The picture as the board reads it now (an object URL of `canvas`, or the saved one's). */
  url: string | null;
  /** The ground under the table, from above (see groundTile), and where the board reads it. */
  tile: HTMLCanvasElement | null;
  tileUrl: string | null;
  draft: Panorama;
  /** The table's own panorama being changed, if it is that. */
  editing?: string;
  busy?: boolean;
}
let making: Making | null = null;
const urls: string[] = [];

/** Lay a photo out as a panorama of PANO_W × PANO_W/2. */
function compose(m: Making): HTMLCanvasElement {
  const W = PANO_W, H = PANO_W / 2, src = m.photo!, cv = m.canvas ?? document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  if (m.equi) { g.drawImage(src, 0, 0, W, H); return cv; }
  const { copies, cw, ch, y } = wrapLayout(src.width, src.height, W, H, m.horizon, m.cover);
  // The photo's top and bottom rows, softened across: drawn on up into the sky and down into the ground.
  const edge = (fromTop: boolean): HTMLCanvasElement => {
    const e = document.createElement('canvas');
    e.width = 48; e.height = 1;
    const rows = Math.max(1, Math.round(src.height * 0.04));
    e.getContext('2d')!.drawImage(src, 0, fromTop ? 0 : src.height - rows, src.width, rows, 0, 0, 48, 1);
    return e;
  };
  const top = edge(true), bottom = edge(false);
  for (let i = 0; i < copies; i++) {
    g.save();
    const x = i * cw;
    if (i % 2) { g.translate(x + cw, 0); g.scale(-1, 1); } else g.translate(x, 0);
    g.drawImage(top, 0, 0, 48, 1, 0, 0, cw, Math.max(0, y));
    g.drawImage(bottom, 0, 0, 48, 1, 0, y + ch, cw, Math.max(0, H - y - ch));
    g.drawImage(src, 0, y, cw, ch);
    g.restore();
  }
  // Fade the drawn-on edges into one colour each, straight up and straight down, where copies would show their seams most.
  const avg = (e: HTMLCanvasElement) => { const d = e.getContext('2d')!.getImageData(0, 0, 48, 1).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } return `${(r / 48) | 0},${(gg / 48) | 0},${(b / 48) | 0}`; };
  const up = g.createLinearGradient(0, 0, 0, Math.max(1, y)), sky = avg(top);
  up.addColorStop(0, `rgba(${sky},1)`); up.addColorStop(1, `rgba(${sky},0)`);
  g.fillStyle = up; g.fillRect(0, 0, W, Math.max(0, y));
  const down = g.createLinearGradient(0, y + ch, 0, H), ground = avg(bottom);
  down.addColorStop(0, `rgba(${ground},0)`); down.addColorStop(1, `rgba(${ground},.9)`);
  g.fillStyle = down; g.fillRect(0, y + ch, W, H - y - ch);
  return cv;
}

/**
 * The ground under the table, from straight above: for a 360° photo, read out of the panorama
 * (groundTile); for any other photo, a square from the middle of its bottom edge, the ground nearest the camera.
 */
function tileOf(m: Making, px: Uint8ClampedArray, sun?: readonly number[]): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = TILE_W;
  const g = cv.getContext('2d')!;
  if (m.equi) g.putImageData(new ImageData(groundTile(px, PANO_W, PANO_W / 2, TILE_W, tileAzimuth(sun)) as Uint8ClampedArray<ArrayBuffer>, TILE_W, TILE_W), 0, 0);
  else {
    const src = m.photo!, side = Math.min(src.width, Math.round(src.height * 0.3));
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, (src.width - side) / 2, src.height - side, side, side, 0, 0, TILE_W, TILE_W);
  }
  return cv;
}

/** A canvas as a file no heavier than `max`, `w` wide: WebP where the browser can write it, else JPEG. */
async function encode(cv: HTMLCanvasElement, w: number, max: number): Promise<{ bytes: Uint8Array; mime: string } | null> {
  let src = cv;
  if (cv.width !== w) {
    const hh = Math.round((w * cv.height) / cv.width);
    src = document.createElement('canvas');
    src.width = w; src.height = hh;
    const g = src.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cv, 0, 0, w, hh);
  }
  for (let q = 0.86; q >= 0.4; q -= 0.08) {
    let b = await new Promise<Blob | null>((r) => src.toBlob(r, 'image/webp', q));
    if (!b || b.type !== 'image/webp') b = await new Promise<Blob | null>((r) => src.toBlob(r, 'image/jpeg', q)); // Safari writes no WebP
    if (b && b.size <= max) return { bytes: new Uint8Array(await b.arrayBuffer()), mime: b.type };
  }
  return null;
}

function forget(): void {
  for (const u of urls.splice(0)) URL.revokeObjectURL(u);
  making?.photo?.close();
  making = null;
}

export function registerSkyPages(s: Session, notice: Notice): void {
  const body = () => document.getElementById('prepBody');
  const showing = (id: string) => !document.getElementById('prepPages')?.hidden && body()?.dataset.page === id;

  // ---- Prep → Around the table ----
  function gallery(el: HTMLElement, ctx: PrepCtx): void {
    el.innerHTML = '';
    const now = s.worldNow(), own = s.skies.own();
    el.append(
      h('p', { class: 'hint', text: 'What stands round the table on this board: a 360° photograph, its ground under the table and its sky over it. It lights the scene too.' }),
      panoStrip(s, now, (id) => s.setWorld(id)),
      h('div', { class: 'chips' }, btn('Make your own', () => { forget(); ctx.open(MAKE_PAGE); }, { icon: 'camera', cls: 'primary' })),
    );
    if (own.length) {
      el.append(h('h3', { text: 'This table’s own' }));
      for (const p of own) {
        el.append(h('div', { class: 'line' }, h('b', { text: p.name }),
          btn('Change', () => { forget(); making = { photo: null, equi: true, horizon: 0.5, cover: 0.5, canvas: null, url: s.skies.url(p), tile: null, tileUrl: s.skies.tile(p), draft: { ...p }, editing: p.id }; ctx.open(MAKE_PAGE); }, { icon: 'turn' }),
          btn('', () => { if (now === p.id) s.setWorld(TABLE); s.skies.remove(p.id); notice.say(`${p.name} is gone from this table.`); }, { icon: 'trash', title: `Remove ${p.name}` }),
        ));
      }
    }
    const credits = [...new Set(s.skies.presets.map((p) => p.credit).filter(Boolean))];
    if (credits.length) el.append(h('p', { class: 'hint small', text: `Photographs: ${credits.join('; ')}.` }));
  }
  registerPrepPage({
    id: SKIES_PAGE, title: 'Around the table', icon: 'sun', order: 15, hint: 'A world round the table, or one of your own photos',
    now: () => s.skies.get(s.worldNow())?.name ?? '',
    render: gallery, update: (el, ctx) => gallery(el, ctx),
  });

  // ---- make your own ----
  /** Show the draft on this device's board. */
  const show = () => { if (making) s.previewWorld(making.draft, making.url, making.tileUrl); };
  function picture(): void {
    if (!making?.photo) return;
    making.canvas = compose(making);
    making.canvas.toBlob((b) => {
      if (!b || !making) return;
      const u = URL.createObjectURL(b);
      urls.push(u);
      making.url = u;
      show();
      // The board keeps the picture it has read: the older URLs can go once it has this one.
      while (urls.length > 2) URL.revokeObjectURL(urls.shift()!);
    }, 'image/jpeg', 0.9);
  }
  let again: ReturnType<typeof setTimeout> | undefined;
  const pictureSoon = () => { clearTimeout(again); again = setTimeout(picture, 160); };

  async function take(file: File, el: HTMLElement, ctx: PrepCtx): Promise<void> {
    let photo: ImageBitmap;
    try { photo = await createImageBitmap(file); } catch { notice.say('That file is not a picture this device can read.'); return; }
    if (photo.width * photo.height > MAX_PIXELS) { photo.close(); notice.say('That photo is too large to work with here (60 megapixels at most).'); return; }
    forget();
    const equi = isEquirect(photo.width, photo.height), name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 32) || 'My sky';
    const mk: Making = making = {
      photo, equi, horizon: 0.55, cover: equi ? 1 : 0.42, canvas: null, url: null, tile: null, tileUrl: null,
      draft: { v: PANO_FORMAT, id: 'draft', name, file: 'draft.webp', turn: 0, height: 14, exposure: 1, light: 'day', tileSize: 2.5, sky: '#7f9fc4', horizon: '#c6d2dc', ground: '#6b7a4e' },
    };
    mk.canvas = compose(mk);
    const px = mk.canvas.getContext('2d')!.getImageData(0, 0, mk.canvas.width, mk.canvas.height).data;
    const m = measure(px, mk.canvas.width, mk.canvas.height);
    mk.draft = { ...mk.draft, sky: m.sky, horizon: m.horizon, ground: m.ground, light: m.light, ...(m.sun && { sun: m.sun }) };
    mk.tile = tileOf(mk, px, m.sun);
    mk.tile.toBlob((b) => { if (!b || making !== mk) return; const u = URL.createObjectURL(b); urls.push(u); mk.tileUrl = u; show(); }, 'image/jpeg', 0.9);
    picture();
    maker(el, ctx);
  }

  async function save(ctx: PrepCtx): Promise<void> {
    const m = making;
    if (!m || m.busy || !s.full()) return;
    const name = m.draft.name.trim() || 'My sky';
    if (m.editing) {
      s.skies.update({ ...m.draft, name });
      s.setWorld(m.editing);
      notice.say(`${name} changed.`);
      forget(); s.previewWorld(); ctx.back();
      return;
    }
    if (!m.canvas) return;
    m.busy = true;
    maker(body()!, ctx);
    try {
      const [pic, thumb, tile] = await Promise.all([encode(m.canvas, PANO_W, PANO_BYTES), encode(m.canvas, THUMB_W, THUMB_BYTES), m.tile ? encode(m.tile, TILE_W, TILE_BYTES) : null]);
      if (!pic || !thumb) throw new Error('too big');
      const taken = (id: string) => s.skies.known(id);
      const { file: _file, ...rest } = m.draft;
      const p = await s.skies.save({ ...rest, id: ownPanoId(s.meId, name, taken), name }, { picture: pic.bytes, thumb: thumb.bytes, tile: tile?.bytes }, pic.mime);
      s.setWorld(p.id);
      notice.say(`${name} is round this table now, for everyone. It is in Around the table.`);
      forget(); s.previewWorld(); ctx.back();
    } catch {
      m.busy = false;
      notice.say('That picture could not be kept. Try again, or a smaller photo.');
      if (showing(MAKE_PAGE)) maker(body()!, ctx);
    }
  }

  function maker(el: HTMLElement, ctx: PrepCtx): void {
    el.innerHTML = '';
    const panel = h('div', { id: 'sky' });
    el.append(panel);
    if (!making) {
      const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const f = file.files?.[0]; if (f) void take(f, el, ctx); file.value = ''; } });
      panel.append(file,
        h('p', { class: 'hint', html: 'A <b>360° photo</b> (twice as wide as it is high, as phones and 360° cameras take them) is used as it is.<br>Any <b>other photo</b> of a landscape is wrapped round the table.' }),
        h('div', { class: 'chips' }, btn('Choose a photo', () => file.click(), { icon: 'open', cls: 'primary' })),
        h('p', { class: 'hint small', text: 'It is kept as a file for this table (as your own pieces are), and everyone at the table sees it.' }),
      );
      fit();
      return;
    }
    const m = making, d = m.draft;
    const set = (patch: Partial<Panorama>, picture = false) => { m.draft = { ...m.draft, ...patch }; if (picture) pictureSoon(); else show(); };
    const dial = (label: string, key: string, min: number, max: number, step: number, value: number, onInput: (v: number) => void, fmt: (v: number) => string = String) => {
      const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label, 'data-dial': key }), out = h('output', { text: fmt(value) });
      input.oninput = () => { out.textContent = fmt(+input.value); onInput(+input.value); };
      return h('label', { class: 'slider' }, h('span', { text: label }), input, out);
    };
    const name = h('input', { type: 'text', class: 'skyName', maxlength: 32, value: d.name, 'aria-label': 'Name', placeholder: 'Name it', oninput: () => { m.draft = { ...m.draft, name: name.value }; } });
    const [round, up] = d.sun ? sunAngles(d.sun) : [90, 40];
    const scroll = h('div', { class: 'skyBody' },
      name,
      dial('Turn', 'turn', 0, 359, 1, d.turn, (v) => set({ turn: v }), (v) => `${v}°`),
      dial('Ground', 'height', 3, 40, 0.5, d.height, (v) => set({ height: v })),
      dial('Brightness', 'exposure', 0.4, 2, 0.05, d.exposure, (v) => set({ exposure: v })),
      (m.tile || m.tileUrl) && dial('Ground detail', 'tileSize', 0.5, 8, 0.1, d.tileSize, (v) => set({ tileSize: v }), (v) => `${v}`),
      !m.equi && m.photo && dial('Horizon', 'horizon', 0.15, 0.85, 0.01, m.horizon, (v) => { m.horizon = v; pictureSoon(); }, (v) => `${Math.round(v * 100)}%`),
      !m.equi && m.photo && dial('Photo size', 'cover', 0.2, 0.8, 0.01, m.cover, (v) => { m.cover = v; pictureSoon(); }, (v) => `${Math.round(v * 100)}%`),
      h('div', { class: 'tedSeg', role: 'group', 'aria-label': 'Light' }, ...(['day', 'dusk', 'night'] as const).map((l) => btn(LIGHT_LABEL[l], () => { set({ light: l }); maker(el, ctx); }, { on: d.light === l }))),
      h('div', { class: 'chips' }, btn(d.sun ? 'Sun: on' : 'Sun: none', () => { const { sun: _s, ...rest } = m.draft; m.draft = d.sun ? rest : { ...rest, sun: sunFromAngles(round, up) }; show(); maker(el, ctx); }, { icon: 'sun', on: !!d.sun, title: 'Where shadows fall from' })),
      d.sun && dial('Sun round', 'sunRound', 0, 359, 1, round, (v) => set({ sun: sunFromAngles(v, sunAngles(m.draft.sun ?? [0, 1, 0])[1]) }), (v) => `${v}°`),
      d.sun && dial('Sun height', 'sunUp', 0, 90, 1, up, (v) => set({ sun: sunFromAngles(sunAngles(m.draft.sun ?? [1, 0, 0])[0], v) }), (v) => `${v}°`),
    );
    panel.append(scroll, h('div', { class: 'chips skyDo' },
      btn(m.busy ? 'Keeping…' : m.editing ? 'Save changes' : 'Keep it for this table', () => void save(ctx), { icon: 'check', cls: 'primary', disabled: !!m.busy || !s.full() }),
      btn('Another photo', () => { forget(); s.previewWorld(); maker(el, ctx); }, { icon: 'open', disabled: !!m.busy }),
    ));
    fit();
  }

  /** Tell the board what the panel covers, so the table sits in the middle of what is left (as the theme editor does). */
  function fit(): void {
    const panel = document.getElementById('sky'), bar = document.getElementById('prepBar');
    if (!panel || !bar || !showing(MAKE_PAGE)) return;
    const r = panel.getBoundingClientRect(), top = Math.round(bar.getBoundingClientRect().bottom);
    if (r.left > innerWidth * 0.2) s.board.setInset(-top, Math.round(innerWidth - r.left));
    else s.board.setInset(Math.round(innerHeight - r.top) - top, 0);
  }

  registerPrepPage({ id: MAKE_PAGE, title: 'Your own world', icon: 'camera', listed: false, see: true, render: maker });

  // Leaving the page (Back, the phone's back, Prep closing): the board goes back to what the table has, and has its whole screen.
  const shell = document.getElementById('prepPages'), pageBody = body();
  let was = false;
  const left = () => {
    const now = showing(MAKE_PAGE);
    if (was && !now) { clearTimeout(again); forget(); s.previewWorld(); s.board.setInset(0, 0); }
    was = now;
  };
  if (shell && pageBody) {
    const watch = new MutationObserver(left);
    watch.observe(shell, { attributes: true, attributeFilter: ['hidden'] });
    watch.observe(pageBody, { attributes: true, attributeFilter: ['data-page'] });
  }
  addEventListener('resize', () => { if (showing(MAKE_PAGE)) fit(); });
  // A change being made shows itself at once (the page opened from Change: the saved picture, as it sits).
  const firstShow = new MutationObserver(() => { if (showing(MAKE_PAGE) && making?.editing) show(); });
  if (pageBody) firstShow.observe(pageBody, { attributes: true, attributeFilter: ['data-page'] });

}
