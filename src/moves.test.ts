import { describe, expect, it } from 'vitest';
import { MAX_OWN, cleanName, clipOf, isPose, matchClips, ownMoves, parseAnim, words } from './moves';

const clips = (...names: [string, number][]) => names.map(([name, dur]) => ({ name, dur }));

describe('a clip name is read for its words', () => {
  it('takes off rig prefixes, numbering and packaging, and splits camelCase and snake_case', () => {
    expect(words('Armature|Walk')).toEqual(['walk']);
    expect(words('CharacterArmature|Idle_Neutral')).toEqual(['idle', 'neutral']);
    expect(words('mixamo.com')).toEqual([]);
    expect(words('Take 001')).toEqual([]);
    expect(words('SwordSlash02.001')).toEqual(['sword', 'slash']);
    expect(words('mixamorig:Hit_Reaction')).toEqual(['hit', 'reaction']);
  });
  it('names a move as a person would say it', () => {
    expect(cleanName('Sword_Slash_02', 'Move 1')).toBe('Sword slash');
    expect(cleanName('mixamo.com', 'Move 3')).toBe('Move 3');
    expect(cleanName('A'.repeat(60), 'x').length).toBe(24);
  });
  it('knows a T-pose is not a move', () => {
    expect(isPose('T-Pose')).toBe(true);
    expect(isPose('Armature|TPose')).toBe(true);
    expect(isPose('Idle')).toBe(false);
  });
});

describe('clips are matched to verbs', () => {
  it('the usual names of the usual packs', () => {
    const m = matchClips(clips(['Idle', 4], ['Walk', 1], ['Run', 0.7], ['Death', 2.5], ['Sword_Slash', 1.2], ['HitReact', 0.6], ['Wave', 2], ['Victory', 3], ['Spin_Kick', 1]));
    expect(m.v).toEqual({ idle: 0, walk: 1, die: 3, attack: 4, hurt: 5, wave: 6, cheer: 7 });
    // What says no verb, or a verb already taken by a clip that says it better, is a move of its own.
    expect(m.own.map(([i, n]) => [i, n])).toEqual([[2, 'Run'], [8, 'Spin kick']]);
  });
  it('Quaternius and Kenney style names', () => {
    const m = matchClips(clips(['CharacterArmature|Idle', 3], ['CharacterArmature|Walk', 1], ['CharacterArmature|Death', 2], ['CharacterArmature|Punch', 0.8], ['CharacterArmature|HitReact', 0.5], ['CharacterArmature|Idle_Neutral', 5]));
    expect(m.v.idle).toBe(5); // two idles: a state takes the longer
    expect(m.v).toMatchObject({ walk: 1, die: 2, attack: 3, hurt: 4 });
    expect(m.own).toEqual([[0, 'Idle 2']]);
  });
  it('a run stands in for a walk only when there is no walk', () => {
    expect(matchClips(clips(['Idle', 2], ['Running', 0.8])).v).toEqual({ idle: 0, walk: 1 });
    expect(matchClips(clips(['Walking', 1], ['Running', 0.8])).v.walk).toBe(0);
  });
  it('when the names say nothing, the only or the longest clip is the idle', () => {
    expect(matchClips(clips(['mixamo.com', 2])).v).toEqual({ idle: 0 });
    const m = matchClips(clips(['Take 001', 1], ['Take 002', 6], ['Take 003', 2]));
    expect(m.v).toEqual({ idle: 1 });
    expect(m.own.map(([i, n]) => [i, n])).toEqual([[0, 'Move 1'], [2, 'Move 2']]);
  });
  it('never makes a T-pose a move, never names a move as a verb, never two moves alike', () => {
    const m = matchClips(clips(['TPose', 1], ['Dance', 2], ['Dance', 3], ['Hello', 1], ['Greeting', 1]));
    expect(m.v.cheer).toBe(1);
    expect(m.v.wave).toBe(3);
    expect(m.own.map(([, n]) => n)).toEqual(['Dance', 'Greeting']);
    expect(m.own.some(([i]) => i === 0)).toBe(false);
  });
  it('keeps at most a dozen moves of its own', () => {
    expect(matchClips(clips(...Array.from({ length: 16 }, (_, i): [string, number] => [`Combo${String.fromCharCode(65 + i)}x`, 1]))).own.length).toBeLessThanOrEqual(MAX_OWN);
  });
});

describe('a stored mapping', () => {
  it('is read strictly', () => {
    expect(parseAnim(null)).toBeNull();
    expect(parseAnim({ clips: [] })).toBeNull();
    const a = parseAnim({ clips: ['Idle', 'Walk', 7], v: { idle: 0, walk: 1, fly: 1, die: 9, attack: 1.5 }, own: [[2, '  Big   swing '], [2, 'idle'], [5, 'Nope'], [1, 'big swing'], 'x'] })!;
    expect(a.clips).toEqual(['Idle', 'Walk', '']);
    expect(a.v).toEqual({ idle: 0, walk: 1 });
    expect(a.own).toEqual([[2, 'Big swing']]);
  });
  it('says which clip plays a verb or a move of its own, and lists the moves', () => {
    const a = parseAnim({ clips: ['Idle', 'Walk', 'Slash'], v: { idle: 0, walk: 1 }, own: [[2, 'Slash']] })!;
    expect(clipOf(a, 'walk')).toBe(1);
    expect(clipOf(a, 'attack')).toBe(-1);
    expect(clipOf(a, 'slash')).toBe(2);
    expect(clipOf(null, 'idle')).toBe(-1);
    expect(ownMoves(a)).toEqual(['Slash']);
  });
});
