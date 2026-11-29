// What a figure's model can do, in the app's words. Pure — unit-tested in moves.test.ts.
//
// The app never plays an animation by its name in the file: it plays a *verb*. States follow
// from what is stored (`idle`; `walk` while a figure is on its way; `die` once it is knocked
// down), and moments are played once (`attack`, `hurt`, and the emotes). Each model says, once,
// which of its clips is which verb (`anim.v`), and which other clips are moves of its own
// (`anim.own`, named for people). A verb a model has no clip for falls back to the movement the
// app has always made (board.ts), so every figure works the same at the table.
//
// The importer guesses the mapping from the clips' names (`matchClips`, synonyms in moves.json),
// and the GM checks it with the model playing in front of them.
import RAW from './moves.json';

export const VERBS = ['idle', 'walk', 'die', 'attack', 'hurt', 'cheer', 'wave', 'think', 'love', 'sleep'] as const;
export type Verb = (typeof VERBS)[number];
/** Verbs that are states, played over and over while they last. */
export const LOOPED: readonly Verb[] = ['idle', 'walk'];
/** What a stored model may hold. */
export const MAX_CLIPS = 16, MAX_OWN = 12, NAME_LEN = 24;
/** The longest a clip is kept (seconds), and how often its keys are kept. */
export const CLIP_SECONDS = 12, CLIP_FPS = 15;

export interface Clip { name: string; dur: number }
/** A model's moves, as stored in its entry: the clips' names (in the file's order), verb → clip, and moves of its own. */
export interface Anim { clips: string[]; v: Partial<Record<Verb, number>>; own: [clip: number, name: string][] }

const isVerb = (s: unknown): s is Verb => typeof s === 'string' && (VERBS as readonly string[]).includes(s);
const VERB_WORDS = RAW.verbs as Record<Verb, { words: string[]; near: string[] }>;
const NOISE = new Set(RAW.noise), SKIP = RAW.skip.map((s) => s.replace(/\s+/g, ''));

/** The words of a clip's name: rig prefixes, numbering and packaging taken off, camelCase and snake_case split, lower case. */
export function words(name: string): string[] {
  const tail = String(name).split(/[|:/\\]/).filter((s) => s.trim()).pop() ?? '';
  return tail
    .replace(/\.\d+$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !/^\d+$/.test(w) && !NOISE.has(w));
}

/** A clip's name as a person would say it ("Sword_Slash_02" → "Sword slash"); `fallback` if nothing is left. */
export function cleanName(name: string, fallback: string): string {
  const w = words(name).join(' ');
  const out = (w ? w[0].toUpperCase() + w.slice(1) : fallback).slice(0, NAME_LEN).trim();
  return out || fallback;
}

/** A clip that is only the model standing as it was built (a T-pose): never a move. */
export const isPose = (name: string): boolean => { const w = words(name).join(''); return !!w && SKIP.some((s) => w === s); };

/** How well a clip's words say a verb: 4 a phrase, 3 a word, 2 a word inside a word, 1 a near word, 0 not at all. */
export function score(ws: readonly string[], verb: Verb): number {
  const { words: own, near } = VERB_WORDS[verb], joined = ` ${ws.join(' ')} `;
  let best = 0;
  for (const w of own) {
    if (w.includes(' ')) { if (joined.includes(` ${w} `)) best = Math.max(best, 4); continue; }
    if (ws.includes(w)) best = Math.max(best, 3);
    else if (w.length >= 4 && ws.some((x) => x.length > w.length && x.includes(w))) best = Math.max(best, 2);
  }
  if (!best && near.some((w) => ws.includes(w))) best = 1;
  return best;
}

/**
 * Guess which clip is which verb, and which are moves of the model's own. Every clip says at most
 * one verb, the best-said first; a verb said equally well by two clips takes, for a state, the
 * longer, for a moment the first. When the names say nothing (every clip is "mixamo.com" or
 * "Take 001"), the only clip, or the longest of them, is the idle.
 */
export function matchClips(clips: readonly Clip[]): Pick<Anim, 'v' | 'own'> {
  const ws = clips.map((c) => words(c.name)), pairs: { c: number; v: Verb; s: number }[] = [];
  clips.forEach((c, i) => { if (isPose(c.name)) return; for (const v of VERBS) { const s = score(ws[i], v); if (s) pairs.push({ c: i, v, s }); } });
  const dur = (i: number) => clips[i].dur;
  pairs.sort((a, b) => b.s - a.s || (a.v === b.v ? (LOOPED.includes(a.v) ? dur(b.c) - dur(a.c) : 0) : VERBS.indexOf(a.v) - VERBS.indexOf(b.v)) || a.c - b.c);
  const v: Partial<Record<Verb, number>> = {}, used = new Set<number>();
  for (const p of pairs) if (v[p.v] === undefined && !used.has(p.c)) { v[p.v] = p.c; used.add(p.c); }
  if (v.idle === undefined) {
    const mute = clips.map((c, i) => i).filter((i) => !used.has(i) && !isPose(clips[i].name) && !ws[i].length);
    if (mute.length) {
      const longest = mute.reduce((a, b) => (dur(b) > dur(a) ? b : a));
      v.idle = longest; used.add(longest);
    }
  }
  const own: [number, string][] = [], taken = new Set<string>(VERBS);
  clips.forEach((c, i) => {
    if (used.has(i) || isPose(c.name) || own.length >= MAX_OWN) return;
    let name = cleanName(c.name, `Move ${own.length + 1}`), n = 2;
    while (taken.has(name.toLowerCase())) name = `${cleanName(c.name, 'Move').slice(0, NAME_LEN - 3)} ${n++}`;
    taken.add(name.toLowerCase());
    own.push([i, name]);
  });
  return { v, own };
}

/** A model's moves from untrusted data, clamped; null if there are none worth keeping. */
export function parseAnim(raw: unknown): Anim | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.clips)) return null;
  const clips = r.clips.slice(0, MAX_CLIPS).map((c) => (typeof c === 'string' ? c.slice(0, 64) : ''));
  if (!clips.length) return null;
  const ok = (i: unknown): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < clips.length;
  const v: Partial<Record<Verb, number>> = {};
  if (r.v && typeof r.v === 'object') for (const [k, i] of Object.entries(r.v as Record<string, unknown>)) if (isVerb(k) && ok(i)) v[k] = i;
  const own: [number, string][] = [], names = new Set<string>(VERBS);
  for (const o of Array.isArray(r.own) ? r.own : []) {
    if (own.length >= MAX_OWN || !Array.isArray(o) || !ok(o[0]) || typeof o[1] !== 'string') continue;
    const name = o[1].replace(/\s+/g, ' ').trim().slice(0, NAME_LEN);
    if (!name || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    own.push([o[0], name]);
  }
  return { clips, v, own };
}

/** The clip a model plays for a move: a verb (else nothing: the app's own movement stands in), or one of its own moves by name. -1: none. */
export function clipOf(anim: Anim | null | undefined, move: string): number {
  if (!anim) return -1;
  if (isVerb(move)) return anim.v[move] ?? -1;
  const m = move.toLowerCase();
  return anim.own.find(([, n]) => n.toLowerCase() === m)?.[0] ?? -1;
}

/** The moves a figure offers besides the emotes everyone has: its own, by name. */
export const ownMoves = (anim: Anim | null | undefined): string[] => (anim ? anim.own.map(([, n]) => n) : []);
