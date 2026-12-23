// The authoritative room. Knows nothing about sockets or real time, so the
// checker can run it on a simulated clock and network.
import { Sim, cleanInput, cleanPayload, defaultInput, prepareGame } from './game.js';
import { diff, isObj, pack } from './util.js';

export const MAX_ACTIONS_PER_FRAME = 8;
const NEVER = -1;

export class Room {
  constructor(def, { code = 'ROOM', seed, makeToken, hooks = {}, build = null, rules = null, core = null, share = null }) {
    this.game = prepareGame(def);
    this.code = code;
    this.build = build;
    this.rules = rules;
    this.core = core;
    this.share = share;
    this.makeToken = makeToken;
    this.slots = new Map();
    this.nextId = 1;
    this.events = [];
    this.snapshotEvery = Math.max(1, Math.round(this.game.tickRate / 30));
    this.sim = new Sim(this.game, {
      seed,
      hooks: { ...hooks, emit: (name, data, to) => { if (this.events.length < 500) this.events.push({ name, data: pack(data), to }); } },
    });
    this.trace = hooks.trace;
    this.sim.setup();
  }

  get connectedCount() { return [...this.slots.values()].filter(s => s.send).length; }
  get isFull() { return this.slots.size >= this.game.maxPlayers; }

  /** Connect someone. Returns their slot, or { error }. */
  connect(send, { token, name, close, info, wantsRules } = {}) {
    let slot = [...this.slots.values()].find(s => s.token === token && token);
    const resumed = !!slot;
    if (slot) {
      if (slot.send) { slot.send(JSON.stringify({ t: 'bye', why: 'replaced' })); slot.close?.(); }
      slot.player.connected = true;
      this.trace?.({ connected: [slot.id, true] });
    } else {
      if (this.isFull) return { error: 'full', message: `This room is full (${this.game.maxPlayers} players).` };
      const id = `p${this.nextId++}`;
      const clean = String(name ?? '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 24) || `Player ${id.slice(1)}`;
      const player = { id, name: clean, connected: true };
      const why = this.sim.join(player);
      this.trace?.({ join: { ...player } });
      if (why) return { error: 'refused', message: why };
      slot = { id, player, token: this.makeToken(), queue: [], received: 0, acked: 0, lastInput: defaultInput(this.game), lows: Infinity };
      this.slots.set(id, slot);
    }
    Object.assign(slot, { send, close, sent: null, sentAck: NEVER, awayTicks: 0 });
    slot.send(JSON.stringify({
      t: 'hi', you: slot.id, room: this.code, token: slot.token, resumed, received: slot.received,
      seed: this.game.secretRandom ? null : this.sim.seed, build: this.build,
      game: info ? this.describe() : undefined,
      share: info && this.share?.() || undefined,
      rules: this.game.predict && this.rules && wantsRules ? { ...this.rules, core: wantsRules === 'web' ? this.core : undefined } : undefined,
    }));
    this.sendSnapshot(slot);
    return slot;
  }

  /** What a game engine needs to know, since it cannot read the rules file. */
  describe() {
    const { name, tickRate, input, smooth, smoothAngles, actions, update, lagCompensation, maxPlayers } = this.game;
    return { name, tickRate, input, smooth, smoothAngles, actions: Object.keys(actions), realtime: !!update, lagCompensation, maxPlayers };
  }

  /** The socket dropped. The seat is kept for reconnectSeconds. */
  disconnect(slot, send) {
    if (this.slots.get(slot.id) !== slot || (send && slot.send !== send)) return;
    slot.send = null;
    slot.player.connected = false;
    this.trace?.({ connected: [slot.id, false] });
    slot.awayTicks = 0;
  }

  remove(slot) {
    if (!this.slots.delete(slot.id)) return;
    this.sim.leave(slot.id);
    this.trace?.({ leave: slot.id });
  }

  /** Handle one untrusted message. Returns false if it was malformed. */
  receive(slot, text) {
    let m;
    try { m = JSON.parse(text); } catch { return false; }
    if (!isObj(m)) return false;
    if (m.t === 'leave') { this.remove(slot); return true; }
    if (m.t !== 'f' || !Number.isSafeInteger(m.n)) return false;
    if (m.n <= slot.received) return true; // resent after a reconnect: already have it
    if (m.n > slot.received + 100000) return false;
    slot.received = m.n;
    if (m.i !== undefined) slot.lastInput = cleanInput(this.game, m.i);
    const actions = [], view = Number.isFinite(m.v) ? m.v : undefined;
    if (Array.isArray(m.a)) {
      for (const a of m.a.slice(0, MAX_ACTIONS_PER_FRAME)) {
        if (Array.isArray(a) && typeof a[0] === 'string') actions.push([a[0], cleanPayload(a[1]), `${m.n}-${actions.length}`, view]);
      }
    }
    slot.queue.push({ n: m.n, input: slot.lastInput, actions, view });
    return true;
  }

  // Normally one frame per tick. If frames have been piling up for a second
  // the extra ones are only adding delay, so merge them.
  takeFrames(slot) {
    const q = slot.queue;
    slot.lows = Math.min(slot.lows, q.length);
    let count = Math.min(1, q.length);
    if (q.length > this.game.tickRate) count = q.length - 2;
    else if (this.sim.tick % this.game.tickRate === 0) {
      if (slot.lows >= 2 && Number.isFinite(slot.lows)) count = Math.min(q.length, slot.lows);
      slot.lows = Infinity;
    }
    if (!count) return null;
    const actions = [];
    let last;
    for (let i = 0; i < count; i++) {
      if (i && actions.length + q[0].actions.length > MAX_ACTIONS_PER_FRAME) break;
      last = q.shift();
      actions.push(...last.actions);
    }
    slot.acked = last.n;
    return { input: last.input, actions, view: last.view };
  }

  tick() {
    const { game, sim } = this;
    const moves = {};
    for (const slot of [...this.slots.values()]) {
      if (!slot.send) {
        if (++slot.awayTicks > game.reconnectSeconds * game.tickRate) { this.remove(slot); continue; }
      }
      const m = this.takeFrames(slot);
      if (m) moves[slot.id] = m;
      else if (!slot.send) moves[slot.id] = { input: defaultInput(game) }; // let go of the controls
    }
    this.trace?.({ moves: structuredClone(moves) });
    for (const r of sim.step(moves)) this.events.push({ name: '$reject', data: { action: r.name, reason: r.why }, to: r.id });
    if (sim.tick % this.snapshotEvery === 0) this.broadcast();
  }

  broadcast() {
    const shared = this.game.view || this.game.secret ? null : pack(this.sim.state);
    for (const slot of this.slots.values()) if (slot.send) this.sendSnapshot(slot, shared);
    this.events = [];
  }

  sendSnapshot(slot, shared) {
    let s = shared;
    if (!s) {
      try { s = pack(this.sim.viewFor(slot.id)); }
      catch (e) { this.sim.hooks.error?.('view', e); return; }
    }
    // Private data never travels unless view() returned it.
    const doc = { s, p: this.sim.players.map(p => ({ ...p })), i: this.game.predict ? pack(this.sim.inputs) : 0 };
    if (this.game.predict) Object.assign(doc, { c: this.sim.ids, r: this.game.secretRandom ? 0 : this.sim.draws });
    const d = diff(slot.sent, doc);
    const events = this.events.filter(e => !e.to || e.to === slot.id).map(e => [e.name, e.data]);
    if (!d && slot.acked === slot.sentAck && !events.length) return;
    slot.sent = doc;
    slot.sentAck = slot.acked;
    slot.send(JSON.stringify({ t: 's', k: this.sim.tick, a: slot.acked, d, e: events.length ? events : undefined }));
  }
}
