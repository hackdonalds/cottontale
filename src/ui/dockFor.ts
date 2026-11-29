// What the dock shows. The dock is the only navigation, and it never grows: whatever state
// the table is in, it holds at most six slots, and a new state swaps them for others.
// Pure, so every state can be checked (dockFor.test.ts) before any of it is drawn.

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
  /** A brush is in hand (Build): its name, and what kind of brush it is. */
  armed?: { name: string; turns: boolean; sized: boolean; erasing: boolean; sampling: boolean; size: number; mini?: boolean };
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
  // An area is being dragged out: nothing else to do until it is, but call it off.
  if (gm && s.mode === 'build' && s.area) return [slot('area', 'Area', 'grid', { on: true }), DONE];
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
  if (!gm && !(builds && s.mode === 'build')) {
    return [
      ...(builds ? [slot('build', 'Build', 'cube')] : []), slot('dice', 'Dice', 'dice'), ...(s.sheets && !s.own ? [slot('sheet', 'Sheet', 'sheet')] : []),
      slot('ruler', 'Ruler', 'ruler'), slot('chat', 'Chat', 'chat'), slot('table', 'Table', 'table'),
    ];
  }
  if (s.mode === 'build' && s.armed) {
    const a = s.armed;
    return [
      slot('hand', a.name, 'cube'), slot('rot', 'Turn', 'turn', { off: !a.turns }),
      slot('size', `Size ${a.size}`, 'grow', { off: !a.sized }), slot('sample', 'Pick', 'pick', { on: a.sampling }),
      slot('erase', 'Erase', 'erase', { on: a.erasing }), DONE,
    ];
  }
  if (s.mode === 'build') {
    return [
      slot('play', 'Play', 'play'), slot('pieces', 'Pieces', 'cube'), slot('make', 'Make', 'spark'),
      slot('shape', 'Shape', 'hill'), slot('erase', 'Erase', 'erase'), slot('table', 'Table', 'table'),
    ];
  }
  return [
    slot('build', 'Build', 'cube'), slot('fight', 'Fight', 'swords'), slot('dice', 'Dice', 'dice'),
    slot('quick', 'Quick', 'grid'), slot('tools', 'Tools', 'ruler'), slot('table', 'Table', 'table'),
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
  if (gm && s.mode === 'build' && s.area) return 'Drag over the pieces to select them';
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
    if (a.erasing) return 'Tap or drag over what should go';
    if (a.sized) return 'Tap or drag over the ground';
    if (a.mini) return 'Tap where the figure stands';
    return 'Tap to place, drag to place more';
  }
  return '';
}
