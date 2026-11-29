// A figure that moves, on the table: one copy of a model's skeleton and the clips it plays
// (see moves.ts for what plays when). Fetched with the model reader (modelBuild.ts); the board
// only knows the shape of it (`RigLike` in board.ts).
//
// The geometry and material are the model's own, shared by every copy: a copy is only its bones.
// Nothing moves unless the board asks: a state (idle, walk, down) or a moment played once.
// `busy()` says whether the figure needs frames now (a moment, a walk, a fall, a change between
// them); a figure that only idles is moved on the board's ambient frames, when the device allows.
import * as THREE from 'three';
import { clipOf, type Anim, type Verb } from './moves';

export type RigState = 'idle' | 'walk' | 'down';
/** How long two clips blend into each other: at most FADE, and never more than a fifth of a short clip. */
const FADE = 0.22;
const fadeOf = (a: THREE.AnimationAction | null) => (a ? Math.min(FADE, a.getClip().duration * 0.2) : FADE);

export class RigPlayer {
  readonly mixer: THREE.AnimationMixer;
  state: RigState = 'idle';
  private actions = new Map<number, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  /** The clip playing once (a moment), and the state it goes back to. */
  private once: THREE.AnimationAction | null = null;
  private fading = 0;

  /** `root` is the copy of the model's scene; `source` says which kind of piece it is a copy of. */
  constructor(readonly root: THREE.Object3D, readonly clips: THREE.AnimationClip[], readonly anim: Anim, readonly source: unknown) {
    this.mixer = new THREE.AnimationMixer(root);
    this.toState(true);
  }

  /** Can this figure play a move (a verb, or one of its own moves by name)? */
  has(move: string): boolean { return this.clip(move) >= 0; }
  private clip(move: string): number { const i = clipOf(this.anim, move); return i >= 0 && i < this.clips.length && this.clips[i].duration > 0 ? i : -1; }
  private action(i: number): THREE.AnimationAction {
    let a = this.actions.get(i);
    if (!a) { a = this.mixer.clipAction(this.clips[i]); this.actions.set(i, a); }
    return a;
  }
  /** Show `to` (or the rest pose, for none), blending over FADE seconds. */
  private show(to: THREE.AnimationAction | null, once: boolean, now = false): void {
    if (to === this.current) return;
    if (to) {
      // From the start, every time: a clip played before keeps how far it got and that it had finished.
      if (once || !to.isRunning()) to.reset();
      to.setEffectiveTimeScale(1);
      to.setEffectiveWeight(1);
      to.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
      to.clampWhenFinished = once;
      if (once && now) to.time = to.getClip().duration; // already happened: shown as it ends
      to.play();
    }
    const from = this.current, fade = Math.min(fadeOf(from), fadeOf(to));
    if (from && to && !now) { from.crossFadeTo(to, fade, false); this.fading = fade; }
    else if (from && !now) { from.fadeOut(fade); this.fading = fade; } // back to the pose it was made in, blended
    else if (from) from.stop();
    this.current = to;
    if (now || !from) this.mixer.update(0); // the pose shows at once, even on a device that holds still
  }
  /** The clip the state plays: -1 for none (idle without one holds the rest pose; a walk without one keeps idling). */
  private stateClip(): number {
    if (this.state === 'down') return this.clip('die');
    if (this.state === 'walk') { const w = this.clip('walk'); if (w >= 0) return w; }
    return this.clip('idle');
  }
  private toState(now = false): void {
    if (this.once) return;
    const i = this.stateClip();
    this.show(i >= 0 ? this.action(i) : null, this.state === 'down', now);
  }

  /** Go into a state (stored, or seen: on the way somewhere); `now`: it is already so (a device coming to the table), with no change to watch. */
  set(state: RigState, now = false): void {
    if (state === this.state) return;
    this.state = state;
    if (state === 'down' && this.once) { this.once = null; }
    this.toState(now);
  }
  /** Play a move once. False if this figure has no clip for it, or lies knocked down. */
  play(move: string): boolean { return this.playClip(this.clip(move)); }
  /** Play a clip once by its place in the file (the importer's preview). */
  playClip(i: number): boolean {
    if (i < 0 || i >= this.clips.length || this.state === 'down') return false;
    const a = this.action(i);
    if (this.current === a) { a.reset(); a.play(); this.once = a; return true; }
    this.once = null;
    this.show(a, true);
    this.once = a;
    return true;
  }
  /** Does it need to be drawn every frame now? (A figure that only idles does not.) */
  busy(): boolean {
    if (this.fading > 0 || this.once) return true;
    if (!this.current) return false;
    if (this.state === 'walk' && this.current.loop === THREE.LoopRepeat && this.stateClip() === this.clip('walk') && this.clip('walk') >= 0) return true;
    if (this.state === 'down') return this.current.time < this.current.getClip().duration;
    return false;
  }
  /** Does it have an idle that moves (for the board's ambient frames)? */
  idles(): boolean { return this.state === 'idle' && !this.once && !!this.current && this.current.getClip().duration > 0; }
  /** Move it on by `dt` seconds. A moment plays to its last frame, and only then blends back into the state. */
  update(dt: number): void {
    this.mixer.update(dt);
    if (this.fading > 0) this.fading = Math.max(0, this.fading - dt);
    const o = this.once;
    if (o && (o.time >= o.getClip().duration - 1e-4 || !o.isRunning())) { this.once = null; this.toState(); }
  }
  /** How fast the walk plays (1: as made): a figure hurrying over a long way steps faster. */
  pace(rate: number): void {
    const w = this.clip('walk');
    if (w >= 0) this.action(w).setEffectiveTimeScale(Math.max(0.5, Math.min(2.5, rate)));
  }
  dispose(): void { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.root); }
}

export type { Verb };
