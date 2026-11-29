import { describe, expect, it } from 'vitest';
import { MAX_SLOTS, captionFor, dockFor, type DockState, type Mode, type Role, type Sel } from './dockFor';

const ARMED = { kind: 'piece' as const, name: 'Barrel', turns: true, sampling: false, size: 1 };
const LAND = { ...ARMED, kind: 'land' as const, name: 'Raise', turns: false, brush: 'raise', paint: 'Grass' };
const ERASER = { ...ARMED, kind: 'erase' as const, name: 'Erase', turns: false };
const ids = (s: DockState) => dockFor(s).map((x) => x.id);

describe('the dock', () => {
  it('never holds more than six slots, never repeats one, and always has something for a seated player', () => {
    for (const role of ['gm', 'player', 'display'] as Role[]) for (const mode of ['play', 'build'] as Mode[]) for (const sel of ['none', 'mini', 'theirs', 'piece'] as Sel[]) {
      for (const armed of [undefined, ARMED, LAND, ERASER, { ...ARMED, count: 8 }]) for (const sheets of [false, true]) for (const placing of [false, true]) for (const build of [false, true]) {
        const slots = dockFor({ role, build, mode, sel, armed, sheets, placing, hidden: placing });
        expect(slots.length).toBeLessThanOrEqual(MAX_SLOTS);
        expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);
        expect(slots.length > 0).toBe(role !== 'display');
        for (const s of slots) expect(s.label.length).toBeLessThanOrEqual(10); // a slot is 60px wide on a small phone
      }
    }
  });

  it('switches between Play and Build from the same place', () => {
    expect(ids({ role: 'gm', mode: 'play', sel: 'none' })[0]).toBe('build');
    expect(ids({ role: 'gm', mode: 'build', sel: 'none' })[0]).toBe('play');
    expect(ids({ role: 'player', mode: 'play', sel: 'none' })).not.toContain('build');
  });

  it('gives a player who may build the Build slot and Build\'s docks, and nothing of the GM\'s', () => {
    expect(ids({ role: 'player', build: true, mode: 'play', sel: 'none', sheets: true })).toEqual(['build', 'dice', 'sheet', 'ruler', 'chat', 'table']);
    expect(ids({ role: 'player', build: true, mode: 'build', sel: 'none', armed: LAND })).toEqual(ids({ role: 'gm', mode: 'build', sel: 'none', armed: LAND }));
    expect(ids({ role: 'player', build: true, mode: 'build', sel: 'none' })).toEqual(ids({ role: 'gm', mode: 'build', sel: 'none' }));
    expect(ids({ role: 'player', build: true, mode: 'build', sel: 'none', armed: ARMED })).toEqual(ids({ role: 'gm', mode: 'build', sel: 'none', armed: ARMED }));
    expect(ids({ role: 'player', build: true, mode: 'build', sel: 'piece' })).toEqual(['move', 'turn', 'copy', 'remove', 'more', 'done']);
    expect(ids({ role: 'player', build: true, mode: 'build', sel: 'theirs' })).toEqual(['details', 'done']); // the GM's figures stay put
    expect(ids({ role: 'player', build: true, mode: 'play', sel: 'mini' })).not.toContain('hide');
    expect(ids({ role: 'player', build: true, mode: 'play', sel: 'none', tool: { fog: 'hide' } })).not.toContain('fogHide');
  });

  it('lets the selected thing decide', () => {
    expect(ids({ role: 'gm', mode: 'build', sel: 'piece' })).toEqual(['move', 'turn', 'copy', 'remove', 'more', 'done']);
    expect(ids({ role: 'gm', mode: 'build', sel: 'mini' })).toEqual(['move', 'turn', 'copy', 'remove', 'more', 'done']); // a mini is finished where it is placed
    expect(ids({ role: 'gm', mode: 'play', sel: 'mini', sheets: true })).toEqual(['hp', 'conditions', 'hide', 'sheet', 'more', 'done']);
    expect(ids({ role: 'player', mode: 'play', sel: 'mini' })).toEqual(['hp', 'more', 'done']);
    expect(ids({ role: 'gm', mode: 'play', sel: 'mini' })).toEqual(['hp', 'hide', 'more', 'done']);
    expect(ids({ role: 'player', mode: 'play', sel: 'theirs' })).toEqual(['details', 'done']);
  });

  it('puts the mode first, then only tools, then the Menu', () => {
    expect(ids({ role: 'gm', mode: 'build', sel: 'none' })).toEqual(['play', 'area', 'place', 'land', 'erase', 'table']);
    expect(ids({ role: 'gm', mode: 'play', sel: 'none' })).toEqual(['build', 'dice', 'ruler', 'fog', 'fight', 'table']);
    expect(ids({ role: 'player', mode: 'play', sel: 'none' })).toEqual(['dice', 'ruler', 'chat', 'table']);
    for (const st of [{ role: 'gm', mode: 'build', sel: 'none' }, { role: 'gm', mode: 'play', sel: 'none' }, { role: 'player', mode: 'play', sel: 'none' }] as DockState[]) expect(dockFor(st).at(-1)!.label).toBe('Menu');
  });

  it('lights a tool without choices where it stands, and swaps in the choices of one that has them', () => {
    const erasing = dockFor({ role: 'gm', mode: 'build', sel: 'none', armed: ERASER });
    expect(erasing.map((s) => s.id)).toEqual(ids({ role: 'gm', mode: 'build', sel: 'none' }));
    expect(erasing.find((s) => s.id === 'erase')!.on).toBe(true);
    const area = dockFor({ role: 'gm', mode: 'build', sel: 'none', area: true });
    expect(area.find((s) => s.id === 'area')!.on).toBe(true);
    const land = dockFor({ role: 'gm', mode: 'build', sel: 'none', armed: LAND });
    expect(land.map((s) => s.id)).toEqual(['raise', 'lower', 'level', 'paint', 'size', 'done']);
    expect(land.filter((s) => s.on).map((s) => s.id)).toEqual(['raise']);
    expect(dockFor({ role: 'gm', mode: 'build', sel: 'none', armed: { ...LAND, brush: 'paint', paint: 'Sand' } }).find((s) => s.id === 'paint')).toMatchObject({ label: 'Sand', on: true });
  });

  it('keeps a piece in hand until Done, with its choices in fixed places', () => {
    const block = dockFor({ role: 'gm', mode: 'build', sel: 'none', armed: { ...ARMED, name: 'Grass', turns: false } });
    expect(block.map((s) => s.id)).toEqual(['hand', 'rot', 'sample', 'done']);
    expect(block[0].label).toBe('Grass');
    expect(block[1].off).toBe(true); // a block has no facing, but Turn keeps its place
    expect(ids({ role: 'gm', mode: 'build', sel: 'none', armed: { ...ARMED, count: 8 } })).toEqual(['hand', 'count', 'sample', 'done']); // a scatter: how many, in Turn's place
  });

  it('gives a tool of Play its own dock, with a way out', () => {
    expect(ids({ role: 'gm', mode: 'play', sel: 'none', tool: { ruler: 'circle', blast: true } })).toEqual(['line', 'circle', 'cone', 'blast', 'done']);
    expect(ids({ role: 'player', mode: 'play', sel: 'none', tool: { ruler: 'line' } })).toEqual(['line', 'circle', 'cone', 'done']);
    expect(ids({ role: 'gm', mode: 'play', sel: 'none', tool: { fog: 'hide' } })).toEqual(['fogHide', 'fogShow', 'revealAll', 'asPlayers', 'done']);
    const look = dockFor({ role: 'gm', mode: 'play', sel: 'none', tool: { fog: 'hide', asPlayers: true } });
    expect(look.map((s) => [s.id, !!s.on, !!s.off])).toEqual([['fogHide', false, true], ['fogShow', false, true], ['revealAll', false, true], ['asPlayers', true, false], ['done', false, false]]); // only a view: the brushes wait
    expect(ids({ role: 'player', mode: 'play', sel: 'none', tool: { fog: 'hide' } })).not.toContain('fogHide'); // fog is the GM's
  });

  it('shows what state the table is in', () => {
    expect(dockFor({ role: 'gm', mode: 'build', sel: 'piece', placing: true })[0].on).toBe(true);
    expect(ids({ role: 'player', mode: 'play', sel: 'none', area: true })).not.toContain('area');
    const hide = dockFor({ role: 'gm', mode: 'play', sel: 'mini', hidden: true }).find((s) => s.id === 'hide')!;
    expect([hide.on, hide.label]).toEqual([true, 'Hidden']);
  });

  it('offers to break what the GM tapped in Play, and nothing else until that is answered', () => {
    expect(ids({ role: 'gm', mode: 'play', sel: 'none', breaking: true })).toEqual(['break', 'done']);
    expect(dockFor({ role: 'gm', mode: 'play', sel: 'none', breaking: true })[0]).toMatchObject({ label: 'Break', on: true });
    expect(ids({ role: 'player', mode: 'play', sel: 'none', breaking: true })).not.toContain('break'); // breaking is the GM's
    expect(ids({ role: 'player', build: true, mode: 'play', sel: 'none', breaking: true })).not.toContain('break');
    expect(ids({ role: 'gm', mode: 'build', sel: 'none', breaking: true })).not.toContain('break'); // in Build a tap selects
    expect(ids({ role: 'gm', mode: 'play', sel: 'mini', breaking: true })).not.toContain('break'); // a selected figure decides the dock
    expect(ids({ role: 'gm', mode: 'play', sel: 'none', breaking: true, tool: { ruler: 'line' } })).toContain('line');
  });

  it('captions every modal state, briefly, and nothing else', () => {
    const cap = (st: DockState) => captionFor(st);
    expect(cap({ role: 'gm', mode: 'play', sel: 'none' })).toBe('');
    expect(cap({ role: 'gm', mode: 'build', sel: 'none' })).toBe('');
    expect(cap({ role: 'player', mode: 'play', sel: 'mini' })).toBe('');
    expect(cap({ role: 'display', mode: 'play', sel: 'none', tool: { ruler: 'line' } })).toBe('');
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: ARMED })).toMatch(/^Tap to place/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: ERASER })).toMatch(/land stays/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: LAND })).toMatch(/raise the land/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: { ...LAND, brush: 'paint', paint: 'Sand' } })).toMatch(/paint sand/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: { ...ARMED, sampling: true } })).toMatch(/take one like it/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', armed: { ...ARMED, mini: true } })).toMatch(/figure/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'piece' })).toMatch(/Drag it/);
    expect(cap({ role: 'gm', mode: 'build', sel: 'piece', placing: true })).toBe('Tap where it goes');
    expect(cap({ role: 'gm', mode: 'build', sel: 'none', area: true })).toMatch(/Drag over/);
    expect(cap({ role: 'gm', mode: 'play', sel: 'none', breaking: true })).toMatch(/Break/);
    expect(cap({ role: 'player', mode: 'play', sel: 'none', tool: { ruler: 'cone' } })).toMatch(/cone/);
    expect(cap({ role: 'gm', mode: 'play', sel: 'none', tool: { fog: 'reveal' } })).toMatch(/reveal/);
    expect(cap({ role: 'gm', mode: 'play', sel: 'none', tool: { fog: 'hide', asPlayers: true } })).toMatch(/players see/);
    expect(cap({ role: 'player', mode: 'play', sel: 'none', tool: { fog: 'hide' } })).toBe(''); // not a player's tool
    // Every caption fits one line on the smallest phone.
    for (const st of [{ role: 'gm', mode: 'build', sel: 'none', armed: ERASER }, { role: 'gm', mode: 'build', sel: 'none', armed: { ...LAND, brush: 'paint', paint: 'Gravel' } }, { role: 'gm', mode: 'build', sel: 'piece' }, { role: 'gm', mode: 'play', sel: 'none', breaking: true }, { role: 'gm', mode: 'play', sel: 'none', tool: { fog: 'reveal' } }] as DockState[]) expect(cap(st).length).toBeLessThanOrEqual(40);
  });

  it('drops the player\'s Sheet slot while their own character is in the corner', () => {
    expect(ids({ role: 'player', mode: 'play', sel: 'none', sheets: true, own: true })).toEqual(['dice', 'ruler', 'chat', 'table']);
    expect(ids({ role: 'player', mode: 'play', sel: 'none', sheets: true })).toEqual(['dice', 'sheet', 'ruler', 'chat', 'table']);
    expect(ids({ role: 'player', mode: 'play', sel: 'mini', sheets: true, own: true })).toContain('sheet'); // a figure in hand still has its own
  });
});
