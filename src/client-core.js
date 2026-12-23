// The client half of the netcode, without sockets or real time.
import { Sim, cleanInput, cleanPayload, defaultInput, othersAt, playersAt, prepareGame } from './game.js';
import { clone, isObj, patch } from './util.js';
import { MAX_ACTIONS_PER_FRAME } from './room.js';

const TAU = Math.PI * 2;
const wrap = a => a - TAU * Math.round(a / TAU);

export class ClientCore {
  constructor(def, { send, onEvent, hooks = {} }) {
    this.game = prepareGame(def);
    Object.assign(this, { send, onEvent, hooks });
    this.me = null;
    this.base = null;       // last confirmed server document
    this.baseTick = 0;
    this.pending = [];      // frames the server has not confirmed
    this.nextFrame = 1;
    this.input = defaultInput(this.game);
    this.sentInput = null;
    this.outbox = [];
    this.state = null;      // best guess of "now"
    this.previous = null;   // one tick earlier, for smooth drawing
    this.offsets = new Map();
    this.snapshots = [];
    this.seenFrames = [];   // recent confirmed players, when lagCompensation is on
    this.viewTick = null;   // which moment of the others we are showing
    this.looked = null;     // the exact moment that was last drawn
    this.aimed = null;      // the one on screen when the player acted
    this.players = [];
    this.predictSeed = `${Math.random()}`;
  }

  get ready() { return this.state !== null; }

  setInput(partial) { this.input = cleanInput(this.game, { ...this.input, ...partial }); }

  act(name, payload) {
    if (!Object.hasOwn(this.game.actions, name)) {
      throw new Error(`playsync: no action "${name}". Your game has: ${Object.keys(this.game.actions).join(', ') || '(none)'}`);
    }
    if (!this.outbox.length) this.aimed = this.looked;
    this.outbox.push([name, payload === undefined ? null : cleanPayload(clone(payload))]);
  }

  receive(text, now = 0) {
    const m = JSON.parse(text);
    if (m.t === 'hi') {
      if (this.me && !m.resumed) { this.pending = []; this.nextFrame = 1; }
      this.me = m.you;
      this.seed = m.seed ?? this.predictSeed;
      this.base = null;
      this.seenFrames = [];
      this.viewTick = this.looked = this.aimed = null;
      this.sentInput = null;
      // Anything the old connection lost is sent again; the server drops repeats.
      for (const f of this.pending) if (f.n > m.received) this.sendFrame(f, true);
      return;
    }
    if (m.t !== 's') return;
    if (!this.base && m.d?.[0] !== 0) throw new Error('playsync: an update arrived before the first full copy');
    this.base = patch(this.base, m.d);
    this.baseTick = m.k;
    this.players = this.base.p;
    while (this.pending.length && this.pending[0].n <= m.a) this.pending.shift();
    if (this.game.lagCompensation) {
      this.seenFrames.push({ tick: m.k, players: clone(this.base.s.players || {}) });
      if (this.seenFrames.length > this.game.tickRate) this.seenFrames.shift();
      this.viewTick ??= m.k;
    }
    if (this.game.predict) this.repredict();
    else {
      this.previous = this.state;
      this.state = clone(this.base.s);
      this.snapshots.push({ at: now, state: this.state });
      if (this.snapshots.length > 30) this.snapshots.shift();
    }
    for (const [name, data] of m.e || []) this.onEvent?.(name, data);
  }

  newSim() {
    return new Sim(this.game, {
      seed: this.seed, tick: this.baseTick, state: clone(this.base.s),
      players: this.base.p, inputs: clone(this.base.i || {}),
      hooks: this.game.lagCompensation ? { ...this.hooks, seen: id => (id === this.me ? playersAt(this.seenFrames, this.replayView ?? this.viewTick) : null) } : this.hooks, draws: this.base.r, ids: this.base.c,
    });
  }

  // Others are shown where they really were a moment ago, not guessed ahead.
  // The server is told which moment, so it can judge shots by it.
  advanceView() {
    const target = this.baseTick - Math.max(2, this.game.tickRate * 0.06);
    const off = target - (this.viewTick + 1);
    this.viewTick = Math.abs(off) > this.game.tickRate / 2 ? target : Math.min(this.baseTick, this.viewTick + 1 + off * 0.1);
  }

  /** What this player should react to: used by bots. */
  seen() {
    if (!this.game.lagCompensation || !this.state?.players) return this.state;
    this.looked = this.viewTick;
    return { ...this.state, players: othersAt(this.game, this.state.players, this.me, playersAt(this.seenFrames, this.viewTick)) };
  }

  // Start from what the server confirmed, replay what it hasn't seen yet.
  repredict() {
    const before = this.state;
    const sim = this.newSim();
    let previous = null;
    this.pending.forEach((f, i) => {
      if (i === this.pending.length - 1) previous = clone(sim.state);
      this.replayView = f.view;
      sim.step({ [this.me]: f });
    });
    this.replayView = undefined;
    this.sim = sim;
    this.state = sim.state;
    if (previous || !this.previous) this.previous = previous || clone(sim.state);
    if (before) {
      this.hooks.corrected?.(before, this.state);
      this.addOffsets(before, this.state, '');
    }
  }

  /** Call once per tick. */
  step() {
    if (!this.me || !this.base) return;
    const actions = this.outbox.splice(0, MAX_ACTIONS_PER_FRAME).map(([name, payload], i) => [name, payload, `${this.nextFrame}-${i}`]);
    const inputChanged = JSON.stringify(this.input) !== JSON.stringify(this.sentInput);
    // Without prediction, silence just means "no change".
    if (!this.game.predict && !actions.length && !inputChanged) return;
    const frame = { n: this.nextFrame++, input: { ...this.input }, actions };
    if (this.game.lagCompensation) { frame.view = +((actions.length ? this.aimed : null) ?? this.viewTick).toFixed(2); this.advanceView(); }
    this.pending.push(frame);
    this.sendFrame(frame, inputChanged);
    // After ~2s of silence stop guessing; the connection is probably gone.
    if (this.game.predict && this.pending.length < this.game.tickRate * 2) {
      this.previous = clone(this.state);
      this.sim.step({ [this.me]: frame });
      this.state = this.sim.state;
    } else if (this.game.predict) this.previous = this.state;
  }

  sendFrame(f, withInput) {
    this.sentInput = f.input;
    this.send(JSON.stringify({ t: 'f', n: f.n, v: f.view, i: withInput ? f.input : undefined, a: f.actions.length ? f.actions.map(a => a.slice(0, 2)) : undefined }));
  }

  // Remember how far each moving thing jumped, so drawing can ease it out.
  addOffsets(before, after, path) {
    this.walkPairs(before, after, path, (o, was, k, p, angle) => {
      let d = was - o[k];
      if (angle) d = wrap(d);
      if (Math.abs(d) < 1e-9) return;
      this.offsets.set(p, (this.offsets.get(p) || 0) + d);
    });
  }

  walkPairs(a, b, path, fn) {
    if (!isObj(a) || !isObj(b)) return;
    const byId = Array.isArray(b) && b.length && isObj(b[0]) && b[0].id !== undefined;
    const lookup = byId && Array.isArray(a) ? new Map(a.filter(isObj).map(v => [v.id, v])) : null;
    for (const k of Object.keys(b)) {
      const v = b[k];
      if (isObj(v)) this.walkPairs(lookup ? lookup.get(v.id) : a[k], v, `${path}/${lookup ? v.id : k}`, fn);
      else if (typeof v === 'number' && typeof a[k] === 'number') {
        const angle = this.game.smoothAngles.includes(k);
        if (angle || this.game.smooth.includes(k)) fn(b, a[k], k, `${path}/${k}`, angle);
      }
    }
  }

  /** State for drawing. alpha = progress through the current tick (0..1). */
  render(alpha, elapsed, now = 0) {
    if (!this.state) return null;
    if (!this.game.smooth.length && !this.game.smoothAngles.length) return this.state;
    let from = this.previous, to = this.state, t = alpha;
    if (!this.game.predict) {
      if (!this.game.update) return this.state;
      // Draw slightly in the past, between two real snapshots.
      const at = now - 0.1, s = this.snapshots;
      let i = s.length - 1;
      while (i > 0 && s[i].at > at) i--;
      if (i === s.length - 1) return this.state;
      from = s[i].state; to = s[i + 1].state;
      t = Math.max(0, Math.min(1, (at - s[i].at) / (s[i + 1].at - s[i].at || 1)));
    }
    const out = clone(to);
    this.walkPairs(from, out, '', (o, was, k, p, angle) => {
      const d = angle ? wrap(was - o[k]) : was - o[k];
      o[k] += d * (1 - t);
    });
    if (this.offsets.size) {
      const keep = Math.exp(-elapsed * 12);
      for (const [p, v] of this.offsets) {
        const nv = v * keep;
        if (Math.abs(nv) < 1e-4) this.offsets.delete(p); else this.offsets.set(p, nv);
      }
      this.walkPairs(out, out, '', (o, _was, k, p) => { const v = this.offsets.get(p); if (v) o[k] += v; });
    }
    if (this.game.lagCompensation && out.players && this.viewTick !== null) {
      this.looked = this.viewTick - 1 + alpha;
      out.players = othersAt(this.game, out.players, this.me, playersAt(this.seenFrames, this.looked));
    }
    return out;
  }
}
