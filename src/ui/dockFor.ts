// What the dock shows. The dock is the only navigation, and it never grows: whatever state
// the table is in, it holds at most six slots, and a new state swaps them for others.
// Pure, so every state can be checked (dockFor.test.ts) before any of it is drawn.
//
// Every row has the same four kinds of slot, and only those, so that a slot always means the
// same kind of thing: first the mode (Play or Build — the other one, to go there); then the
// tools of that mode, each of which says what one finger does on the table (no slot opens a
// menu of more tools); and last the Menu, the one place for everything that is not a tool. A
// tool with choices of its own (Place, Land, Measure, Fog) swaps the row for those choices and
// Done; a tool without (Select, Erase) lights up where it stands. What is selected swaps the
// row for what can be done to it.

export type Role = 'gm' | 'player' | 'display';
export type Mode = 'play' | 'build';
/** What is selected: nothing, a mini that is ours to change, a mini we may only look at, or pieces of the scene. */
export type Sel = 'none' | 'mini' | 'theirs' | 'piece';

export interface DockState {
  role: Role;
  /** A player who may build (the GM opened building to the table). */
  build?: boolean;
  mode: Mode;
  sel: Sel;
  /**
   * A brush is in hand (Build): a piece from the library (or a room, a scatter of loose pieces,
   * the copied area), a Land brush, or the eraser. Its name, and what it allows.
   */
  armed?: {
    kind: 'piece' | 'land' | 'erase'; name: string; turns: boolean; sampling: boolean; size: number; mini?: boolean;
    /** The Land brush in hand: raise, lower, level, paint. */
    brush?: string;
    /** What Paint lays down ("Sand"). */
    paint?: string;
    /** A scatter of loose pieces: how many a pour drops. */
    count?: number;
  };
  /** Select area is armed (Build): one finger drags a rectangle over the pieces to select. */
  area?: boolean;
  /** Move was tapped: the next touch says where the selection goes. */
  placing?: boolean;
  /** The table plays by a rules system, so there are character sheets. */
  sheets?: boolean;
  /** A player's own character is in the corner (ui/portrait.ts), and opens its sheet: the dock needs no Sheet slot. */
  own?: boolean;
  /** The selected mini is hidden from the players. */
  hidden?: boolean;
  /** A tool of Play is out: the ruler (and which template), or the GM's fog (hiding or revealing; or only looking, as the players see it). */
  /** A wall, door or thing was tapped in Play and is on offer to be broken (the GM's; `board.offered`). */
  breaking?: boolean;
  tool?: { ruler: 'line' | 'circle' | 'cone'; blast?: boolean } | { fog: 'hide' | 'reveal'; asPlayers?: boolean };
}

export interface Slot {
  /** What a tap does (see ui/dock.ts). */
  id: string;
  label: string;
  /** A drawing from the icon set in index.html. */
  icon: string;
  /** Lit: this is the state the table is in. */
  on?: boolean;
  /** There, in its usual place, but not for what is in hand. */
  off?: boolean;
}

export const MAX_SLOTS = 6;
const slot = (id: string, label: string, icon: string, more: Partial<Slot> = {}): Slot => ({ id, label, icon, ...more });
const DONE = slot('done', 'Done', 'check');

export function dockFor(s: DockState): Slot[] {
  if (s.role === 'display') return []; // the table screen has no chrome at all
  const gm = s.role === 'gm', builds = gm || !!s.build;
  // A mini that is not ours: look, do not touch.
  if (s.sel === 'theirs') return [slot('details', 'Details', 'list'), DONE];
  // Build with something selected: what you can do to it, where it stands.
  if (builds && s.mode === 'build' && s.sel !== 'none') {
    return [
      slot('move', 'Move', 'move', { on: !!s.placing }), slot('turn', 'Turn', 'turn'), slot('copy', 'Duplicate', 'copy'),
      slot('remove', 'Delete', 'trash'), slot('more', 'More', 'more'), DONE,
    ];
  }
  if (s.sel === 'mini') {
    return [
      slot('hp', 'HP', 'heart'), ...(s.sheets ? [slot('conditions', 'Conditions', 'flag')] : []), // conditions are what the table's rules say they are
      ...(gm ? [slot('hide', s.hidden ? 'Hidden' : 'Hide', s.hidden ? 'eyeoff' : 'eye', { on: !!s.hidden })] : []),
      ...(s.sheets ? [slot('sheet', 'Sheet', 'sheet')] : []),
      slot('more', 'More', 'more'), DONE,
    ];
  }
  // A tap on the scenery in Play offers to break it: a second, deliberate tap does it, so a stray touch never costs a wall.
  if (gm && s.mode === 'play' && s.breaking && !s.tool) return [slot('break', 'Break', 'hammer', { on: true }), DONE];
  // A tool of Play is out: its choices, and Done to put it away.
  if (s.mode === 'play' && s.tool && 'ruler' in s.tool) {
    const m = s.tool.ruler;
    return [
      slot('line', 'Distance', 'line', { on: m === 'line' }), slot('circle', 'Radius', 'circle', { on: m === 'circle' }), slot('cone', 'Cone', 'cone', { on: m === 'cone' }),
      ...(gm ? [slot('blast', 'Blast', 'spark', { off: !s.tool.blast })] : []), DONE,
    ];
  }
  if (gm && s.mode === 'play' && s.tool && 'fog' in s.tool) {
    const look = !!s.tool.asPlayers; // seeing as players is only a view: the brushes wait, in their places
    return [
      slot('fogHide', 'Hide', 'fog', { on: !look && s.tool.fog === 'hide', off: look }), slot('fogShow', 'Reveal', 'eye', { on: !look && s.tool.fog === 'reveal', off: look }),
      slot('revealAll', 'Reveal all', 'sun', { off: look }), slot('asPlayers', 'As players', 'pawn', { on: look }), DONE,
    ];
  }
  const MENU = slot('table', 'Menu', 'menu');
  if (!gm && !(builds && s.mode === 'build')) {
    return [
      ...(builds ? [slot('build', 'Build', 'cube')] : []), slot('dice', 'Dice', 'dice'), ...(s.sheets && !s.own ? [slot('sheet', 'Sheet', 'sheet')] : []),
      slot('ruler', 'Measure', 'ruler'), slot('chat', 'Chat', 'chat'), MENU,
    ];
  }
  const a = s.mode === 'build' ? s.armed : undefined;
  // Land: the brushes that work the land itself, and how wide they reach.
  if (a?.kind === 'land') {
    const b = a.brush;
    return [
      slot('raise', 'Raise', 'up', { on: b === 'raise' }), slot('lower', 'Lower', 'down', { on: b === 'lower' }),
      slot('level', 'Flatten', 'line', { on: b === 'level' }), slot('paint', b === 'paint' && a.paint ? a.paint : 'Paint', 'hill', { on: b === 'paint' }),
      slot('size', `Size ${a.size}`, 'grow'), DONE,
    ];
  }
  // Place: the piece in hand (a tap changes it), which way it faces, and taking one like a piece already on the table.
  if (a?.kind === 'piece') {
    return [
      slot('hand', a.name, 'cube'),
      a.count ? slot('count', `× ${a.count}`, 'grid') : slot('rot', 'Turn', 'turn', { off: !a.turns }),
      slot('sample', 'Pick', 'pick', { on: a.sampling }), DONE,
    ];
  }
  if (s.mode === 'build') {
    return [
      slot('play', 'Play', 'play'), slot('area', 'Select', 'grid', { on: !!s.area }), slot('place', 'Place', 'cube'),
      slot('land', 'Land', 'hill'), slot('erase', 'Erase', 'erase', { on: a?.kind === 'erase' }), MENU,
    ];
  }
  return [
    slot('build', 'Build', 'cube'), slot('dice', 'Dice', 'dice'), slot('ruler', 'Measure', 'ruler'),
    slot('fog', 'Fog', 'fog'), slot('fight', 'Fight', 'swords'), MENU,
  ];
}

/**
 * The one line on the dock's top edge while a state of it is modal: what the next touch on the
 * table does. It lasts as long as the state does (a notice fades; this does not), and says
 * nothing when a touch does what it always does. Pure, like the slots.
 */
export function captionFor(s: DockState): string {
  if (s.role === 'display' || s.sel === 'theirs') return '';
  const gm = s.role === 'gm', builds = gm || !!s.build;
  if (builds && s.mode === 'build' && s.area) return 'Drag over the pieces to select them';
  if (builds && s.mode === 'build' && s.sel !== 'none') return s.placing ? 'Tap where it goes' : 'Drag it to move it, or pick an action';
  if (gm && s.mode === 'play' && s.breaking && !s.tool) return 'Break knocks it down; Done leaves it';
  if (s.mode === 'play' && s.tool && 'ruler' in s.tool) {
    return s.tool.ruler === 'circle' ? 'Drag out a circle from its middle' : s.tool.ruler === 'cone' ? 'Drag out a cone from its tip' : 'Drag on the table to measure';
  }
  if (gm && s.mode === 'play' && s.tool && 'fog' in s.tool) {
    if (s.tool.asPlayers) return 'This is what the players see';
    return `Tap a room to ${s.tool.fog === 'hide' ? 'hide' : 'reveal'} it, drag to paint`;
  }
  if (builds && s.mode === 'build' && s.armed) {
    const a = s.armed;
    if (a.sampling) return 'Tap a piece on the table to take one like it';
    if (a.kind === 'erase') return 'Tap or drag to erase. The land stays';
    if (a.kind === 'land') {
      return a.brush === 'raise' ? 'Tap or drag to raise the land' : a.brush === 'lower' ? 'Tap or drag to lower the land'
        : a.brush === 'level' ? 'Drag to flatten the land to where you start' : a.brush === 'paint' && a.paint === 'Plants' ? 'Drag to grow plants. Tap Plants to change'
          : a.brush === 'paint' ? `Drag to paint ${(a.paint ?? 'the ground').toLowerCase()}. Tap it to change`
          : 'Pick a brush';
    }
    if (a.mini) return 'Tap where the figure stands';
    if (a.count) return 'Tap to pour, drag to strew';
    return 'Tap to place, drag to place more';
  }
  return '';
}
