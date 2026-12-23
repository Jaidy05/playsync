// Runs a game's rules. The server and every client share this file.
import { clone, isObj, makeRandom, pack } from './util.js';

export class Reject extends Error {}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Check the rules object and fill in defaults. */
export function prepareGame(def) {
  const fail = m => { throw new Error(`playsync: ${m}`); };
  if (!isObj(def)) fail('the game file must `export default { setup, join, leave, ... }`');
  for (const k of ['setup', 'join', 'leave']) {
    if (typeof def[k] !== 'function') fail(`your game needs a ${k}() function`);
  }
  if (!def.update && !def.actions) fail('your game needs update() (real-time) and/or actions (one-off moves)');
  for (const [k, v] of Object.entries(def.actions || {})) if (typeof v !== 'function') fail(`actions.${k} must be a function`);
  const known = ['name', 'maxPlayers', 'tickRate', 'predict', 'input', 'smooth', 'smoothAngles', 'setup', 'join', 'leave',
    'update', 'actions', 'view', 'invariants', 'bot', 'secret', 'secretRandom', 'publicKeys', 'reconnectSeconds', 'lagCompensation'];
  for (const k of Object.keys(def)) if (!known.includes(k)) fail(`unknown option "${k}". Known options: ${known.join(', ')}`);

  if (def.secret && typeof def.secret !== 'function' && !(Array.isArray(def.secret) && def.secret.every(p => typeof p === 'string'))) {
    fail("secret must be a list of paths, like ['deck', 'players.*.hand']");
  }

  const input = {};
  for (const [k, v] of Object.entries(def.input || {})) {
    const spec = isObj(v) && !Array.isArray(v) ? { ...v } : { default: v };
    if (!['boolean', 'number', 'string'].includes(typeof spec.default)) {
      fail(`input.${k} needs a boolean, number or string default, e.g. ${k}: false or ${k}: { default: 0, min: -1, max: 1 }`);
    }
    input[k] = spec;
  }
  const tickRate = def.tickRate ?? (def.update ? 30 : 10);
  if (!(tickRate >= 1 && tickRate <= 60)) fail('tickRate must be between 1 and 60');
  const predict = def.predict ?? (!!def.update && !def.view && !def.secret);
  if (def.lagCompensation && !(def.update && predict)) fail('lagCompensation needs update() and predict: true');
  return {
    ...def,
    lagCompensation: !!def.lagCompensation,
    name: def.name || 'game',
    maxPlayers: def.maxPlayers ?? 8,
    tickRate,
    dt: 1 / tickRate,
    input,
    actions: def.actions || {},
    // Predicting needs the full state, so it is off when some of it is hidden.
    predict,
    // Knowing the seed means knowing every future card, so it stays private then.
    secretRandom: def.secretRandom ?? !!(def.view || def.secret),
    smooth: def.smooth === false ? [] : def.smooth || ['x', 'y', 'z'],
    smoothAngles: def.smooth === false ? [] : def.smoothAngles || ['angle', 'rotation'],
    publicKeys: def.publicKeys || [],
    reconnectSeconds: def.reconnectSeconds ?? 15,
  };
}

export function defaultInput(game) {
  const out = {};
  for (const k of Object.keys(game.input)) out[k] = game.input[k].default;
  return out;
}

/** Force untrusted input into the declared shape. Never throws. */
export function cleanInput(game, raw) {
  const out = defaultInput(game);
  if (!isObj(raw)) return out;
  for (const [k, spec] of Object.entries(game.input)) {
    if (!Object.hasOwn(raw, k)) continue;
    const v = raw[k];
    if (typeof spec.default === 'boolean') out[k] = v === true;
    else if (typeof spec.default === 'number') {
      if (Number.isFinite(v)) out[k] = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, v));
    } else if (typeof v === 'string') out[k] = v === '__proto__' ? '' : v.slice(0, spec.maxLength ?? 64);
  }
  return out;
}

/** Copy an untrusted payload without prototype tricks or endless nesting. */
export function cleanPayload(v, depth = 0) {
  // Used as a key, this string reaches into every object on the server.
  if (v === '__proto__') return '';
  if (!isObj(v)) return typeof v === 'function' ? null : v;
  if (depth > 8) return null;
  if (Array.isArray(v)) return v.map(x => cleanPayload(x, depth + 1));
  const out = {};
  for (const k of Object.keys(v)) if (!FORBIDDEN_KEYS.has(k)) out[k] = cleanPayload(v[k], depth + 1);
  return out;
}

/**
 * Copy of the state without what this player may not see. "*" matches any key,
 * and a player always sees what is under their own id. Hidden lists become
 * their length, so the page can still draw the right number of face-down cards.
 */
export function hideSecrets(game, state, me, found) {
  const paths = typeof game.secret === 'function' ? game.secret(state) : game.secret;
  let out = state;
  const copied = new Set();
  const own = v => { if (copied.has(v)) return v; const c = Array.isArray(v) ? [...v] : { ...v }; copied.add(c); return c; };
  for (const path of paths) {
    const walk = (v, parts) => {
      if (!isObj(v)) return v;
      const [head, ...rest] = parts;
      const keys = head === '*' ? Object.keys(v).filter(k => k !== me) : Object.hasOwn(v, head) ? [head] : [];
      if (head === '*' ? Object.keys(v).length && !rest.length : keys.length && !rest.length) found?.add(path);
      if (!keys.length) { if (head === '*' && rest.length) for (const k of Object.keys(v)) if (isObj(v[k]) && Object.hasOwn(v[k], rest[0])) found?.add(path); return v; }
      const c = own(v);
      for (const k of keys) c[k] = rest.length ? walk(c[k], rest) : Array.isArray(c[k]) ? c[k].length : null;
      return c;
    };
    out = walk(out, path.split('.'));
  }
  return out;
}

// How far back a shot may be judged. More is kinder to laggy shooters but
// means getting hit a little after reaching cover.
const MAX_REWIND = 0.4;

/** Players as they were at a (fractional) tick, or null. frames: [{ tick, players }] */
export function playersAt(frames, tick) {
  if (!frames.length) return null;
  let i = frames.length - 1;
  while (i > 0 && frames[i].tick > tick) i--;
  const a = frames[i], b = frames[i + 1];
  return { a: a.players, b: b?.players, t: b ? Math.max(0, Math.min(1, (tick - a.tick) / (b.tick - a.tick))) : 0 };
}

/** Copy of a player with only position-like fields moved to where they were. */
export function movedTo(game, now, was, then, t) {
  if (!isObj(now)) return now;
  const out = Array.isArray(now) ? [...now] : { ...now };
  for (const k of Object.keys(out)) {
    if (isObj(out[k])) out[k] = movedTo(game, out[k], was?.[k], then?.[k], t);
    else if (typeof out[k] === 'number' && typeof was?.[k] === 'number') {
      const angle = game.smoothAngles.includes(k);
      if (!angle && !game.smooth.includes(k)) continue;
      let d = typeof then?.[k] === 'number' ? then[k] - was[k] : 0;
      if (angle) d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
      out[k] = was[k] + d * t;
    }
  }
  return out;
}

export function othersAt(game, players, me, at) {
  const out = {};
  for (const [id, p] of Object.entries(players)) {
    out[id] = id === me || !at?.a[id] ? clone(p) : movedTo(game, p, at.a[id], at.b?.[id], at.t);
  }
  return out;
}

const freeze = v => { if (isObj(v)) { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };

function makeCtx(game, { tick, players, emit, random, id, seenBy }) {
  return {
    dt: game.dt,
    tick,
    time: tick * game.dt,
    players,
    random,
    randomInt: (min, max) => min + Math.floor(random() * (max - min + 1)),
    pick: list => list[Math.floor(random() * list.length)],
    shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    },
    id,
    seenBy,
    emit: (name, data, opts) => emit?.(name, data === undefined ? null : data, opts?.to),
    reject: reason => { throw new Reject(reason || 'not allowed'); },
  };
}

/**
 * One copy of a game. The server owns the real one; clients build
 * short-lived ones to predict ahead.
 */
export class Sim {
  constructor(game, { seed, tick = 0, state, players = [], inputs = {}, hooks = {}, draws = 0, ids = 0 }) {
    Object.assign(this, { game, seed, tick, state, players, inputs, hooks, draws, ids });
    this.history = [];
    this.views = {};
  }

  // Randomness and ids do not depend on the tick, so when the server runs
  // something slightly later than a player predicted, both still agree.
  // The world draws from one numbered sequence; each action has its own.
  ctx(actionKey) {
    let random, id;
    if (actionKey) {
      let n = 0;
      random = makeRandom(`${this.seed}|${actionKey}`);
      id = () => `${actionKey}.${n++}`;
    } else {
      random = () => makeRandom(`${this.seed}|${this.draws++}`)();
      id = () => `w${this.ids++}`;
    }
    return makeCtx(this.game, { tick: this.tick, players: this.players, emit: this.hooks.emit, random, id, seenBy: pid => this.seenBy(pid) });
  }

  // Every call into the game's code goes through here.
  call(label, fn) {
    return this.hooks.around ? this.hooks.around(label, fn, this) : fn();
  }

  /** Everyone, placed where this player's screen showed them. Read-only. */
  seenBy(id) {
    const players = this.state.players || {};
    let at = null;
    if (this.hooks.seen) at = this.hooks.seen(id);
    else if (this.game.lagCompensation && this.views[id] !== undefined) {
      at = playersAt(this.history, Math.max(this.tick - MAX_REWIND * this.game.tickRate, Math.min(this.tick, this.views[id])));
    }
    return freeze(othersAt(this.game, players, id, at));
  }

  remember() {
    if (!this.game.lagCompensation) return;
    this.history.push({ tick: this.tick, players: pack(this.state.players || {}) });
    if (this.history.length > MAX_REWIND * this.game.tickRate + 2) this.history.shift();
  }

  setup() {
    this.state = this.call('setup', () => this.game.setup(this.ctx()));
    if (!isObj(this.state) || Array.isArray(this.state)) throw new Error('playsync: setup() must return the starting state object');
  }

  join(player) {
    const backup = clone(this.state);
    this.players = [...this.players, player];
    this.inputs[player.id] = defaultInput(this.game);
    try {
      this.call('join', () => this.game.join(this.state, { id: player.id, name: player.name }, this.ctx()));
      return null;
    } catch (e) {
      this.state = backup;
      this.players = this.players.filter(p => p.id !== player.id);
      delete this.inputs[player.id];
      if (!(e instanceof Reject)) this.hooks.error?.('join', e);
      return e instanceof Reject ? e.message : 'the game could not add you';
    }
  }

  leave(id) {
    this.players = this.players.filter(p => p.id !== id);
    delete this.inputs[id];
    delete this.views[id];
    try { this.call('leave', () => this.game.leave(this.state, id, this.ctx())); }
    catch (e) { if (!(e instanceof Reject)) this.hooks.error?.('leave', e); }
  }

  /** Runs one action. A rejected or crashing action leaves no trace. */
  act(playerId, name, payload, key) {
    if (!Object.hasOwn(this.game.actions, name)) return `there is no action called "${name}"`;
    const backup = clone(this.state);
    try {
      this.call(`actions.${name}`, () => this.game.actions[name](this.state, playerId, payload, this.ctx(key)));
      this.hooks.acted?.(name, playerId, null);
      return null;
    } catch (e) {
      this.state = backup;
      if (e instanceof Reject) { this.hooks.acted?.(name, playerId, e.message); return e.message; }
      this.hooks.error?.(`actions.${name}`, e, payload);
      return 'that action failed';
    }
  }

  /** Advance one tick. moves = { playerId: { input, actions: [[name, payload, key]] } } */
  step(moves) {
    this.tick++;
    const rejected = [];
    for (const id of Object.keys(moves)) {
      if (!this.inputs[id]) continue;
      const m = moves[id];
      if (m.input) this.inputs[id] = m.input;
      if (m.view !== undefined) this.views[id] = m.view;
      for (const [name, payload, key, view] of m.actions || []) {
        if (view !== undefined) this.views[id] = view; // several frames can arrive as one
        const why = this.act(id, name, payload, `${id}-${key}`);
        if (why) rejected.push({ id, name, why });
      }
      if (m.view !== undefined) this.views[id] = m.view;
    }
    if (this.game.update) {
      try { this.call('update', () => this.game.update(this.state, this.inputs, this.ctx())); }
      catch (e) { if (!(e instanceof Reject)) this.hooks.error?.('update', e); }
    }
    if (!this.hooks.seen) this.remember();
    return rejected;
  }

  viewFor(id) {
    const state = this.game.secret ? this.call('secret', () => hideSecrets(this.game, this.state, id, this.hooks.secretFound)) : this.state;
    return this.game.view ? this.call('view', () => this.game.view(state, id)) : state;
  }
}
