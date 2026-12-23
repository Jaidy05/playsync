// Plays a game with simulated people on simulated bad connections and reports
// multiplayer bugs. Runs on virtual time, so minutes of play take seconds.
import { basename } from 'node:path';
import { Room } from './room.js';
import { ClientCore } from './client-core.js';
import { makeBot } from './bot.js';
import { Sim, prepareGame, defaultInput } from './game.js';
import { firstDifference, isObj, makeRandom, pack } from './util.js';

// ---------------------------------------------------------------- findings

class Findings {
  constructor(gameFile) { this.map = new Map(); this.gameName = gameFile ? basename(gameFile) : null; }
  add(level, id, key, info) {
    const k = `${id}|${key}`;
    const old = this.map.get(k);
    if (old) { old.count++; return; }
    this.map.set(k, { level, id, count: 1, ...info });
  }
  where(err) {
    if (!this.gameName) return undefined;
    // The first stack line inside the game's own folder, but never ours.
    for (const line of String(err?.stack || '').split('\n').slice(1)) {
      const m = line.match(/([^\\/()\s]+\.m?js)(?:\?[^:]*)?:(\d+):\d+\)?$/);
      if (m && !line.includes('node:') && !/[\\/]src[\\/](check|game|room|client-core|bot|util|cli)\.js/.test(line)) return `${m[1]}:${m[2]}`;
    }
    return undefined;
  }
  list() {
    const rank = { error: 0, warning: 1 };
    return [...this.map.values()].sort((a, b) => rank[a.level] - rank[b.level]);
  }
}

// ------------------------------------------- things rules must not touch

const FIX_RANDOM = 'Use ctx.random(), ctx.randomInt(min, max), ctx.pick(list), ctx.shuffle(list) or ctx.id().';
const FIX_TIME = 'Use ctx.time (seconds since the room started) or count down with ctx.dt.';
const FIX_TIMER = 'Store a time in the state (state.respawnAt = ctx.time + 3) and compare it in update().';

function installTraps(isInGame, report) {
  const undo = [];
  const trap = (owner, name, label, fix) => {
    const real = owner?.[name];
    if (typeof real !== 'function') return;
    const desc = Object.getOwnPropertyDescriptor(owner, name);
    Object.defineProperty(owner, name, {
      configurable: true, writable: true,
      value(...args) { if (isInGame()) report(label, fix); return Reflect.apply(real, this, args); },
    });
    undo.push(() => { if (desc) Object.defineProperty(owner, name, desc); else delete owner[name]; });
  };
  trap(Math, 'random', 'Math.random()', FIX_RANDOM);
  trap(globalThis.crypto, 'randomUUID', 'crypto.randomUUID()', FIX_RANDOM);
  trap(globalThis.crypto, 'getRandomValues', 'crypto.getRandomValues()', FIX_RANDOM);
  trap(performance, 'now', 'performance.now()', FIX_TIME);
  for (const t of ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']) trap(globalThis, t, `${t}()`, FIX_TIMER);
  trap(globalThis, 'fetch', 'fetch()', 'Rules cannot wait for the network. Load data into the game file, or fetch it on the page.');
  const RealDate = globalThis.Date;
  globalThis.Date = new Proxy(RealDate, {
    construct(t, args, nt) { if (!args.length && isInGame()) report('new Date()', FIX_TIME); return Reflect.construct(t, args, nt === globalThis.Date ? t : nt); },
    apply(t, self, args) { if (isInGame()) report('Date()', FIX_TIME); return Reflect.apply(t, self, args); },
    get(t, k) { if (k === 'now' && isInGame()) report('Date.now()', FIX_TIME); return Reflect.get(t, k); },
  });
  undo.push(() => { globalThis.Date = RealDate; });
  return () => undo.forEach(f => f());
}

/** Finds the first thing in the state that would not survive the network. */
export function findBadValue(root) {
  const seen = new Map();
  const visit = (v, path, parents) => {
    const t = typeof v;
    if (t === 'number') return Number.isFinite(v) ? null : { kind: 'not-a-number', path, what: String(v) };
    if (t === 'function' || t === 'symbol' || t === 'bigint') return { kind: 'not-data', path, what: `a ${t}` };
    if (!isObj(v)) return null;
    if (parents.includes(v)) return { kind: 'cycle', path, what: seen.get(v) };
    if (seen.has(v)) return { kind: 'shared', path, what: seen.get(v) };
    seen.set(v, path);
    const proto = Object.getPrototypeOf(v);
    if (!Array.isArray(v) && proto !== Object.prototype && proto !== null) {
      return { kind: 'not-data', path, what: `a ${v.constructor?.name || 'custom'} object` };
    }
    parents.push(v);
    const keys = Object.keys(v);
    if (Array.isArray(v) && keys.length !== v.length) return { kind: 'not-data', path, what: 'an array with gaps' };
    for (const k of keys) {
      if (v[k] === undefined) {
        if (Array.isArray(v)) return { kind: 'not-data', path: `${path}.${k}`, what: 'undefined inside an array' };
        continue;
      }
      const bad = visit(v[k], `${path}.${k}`, parents);
      if (bad) return bad;
    }
    parents.pop();
    return null;
  };
  return visit(root, 'state', []);
}

const general = path => path.replace(/\.(p\d+)(?=\.|$)/g, '.<player>').replace(/\.(?=[^.]*\d)[^.]+/g, '.*');

const BAD_TEXT = {
  'not-a-number': b => [`${b.path} became ${b.what}`, 'Usually a division by zero, a missing field, or maths on undefined. Players would see null. Guard the calculation.'],
  'not-data': b => [`${b.path} holds ${b.what}`, 'State is sent as JSON. Use plain objects, arrays, strings, numbers, booleans and null. Swap Map for {}, Set for { key: true }, class instances for plain objects plus functions.'],
  cycle: b => [`${b.path} points back to ${b.what}`, 'Store an id instead of the object, e.g. targetId: other.id, then look it up.'],
  shared: b => [`${b.path} is the same object as ${b.what}`, 'After a network copy these become two separate objects and drift apart. Store an id, or copy it with { ...thing }.'],
};

// ------------------------------------------------------------ fake network

class Clock {
  constructor() { this.now = 0; this.heap = []; this.order = 0; }
  at(time, fn) {
    const h = this.heap, item = { time: Math.max(time, this.now), order: this.order++, fn };
    let i = h.push(item) - 1;
    const less = (a, b) => a.time < b.time || (a.time === b.time && a.order < b.order);
    while (i > 0) { const p = (i - 1) >> 1; if (!less(h[i], h[p])) break; [h[i], h[p]] = [h[p], h[i]]; i = p; }
  }
  pop() {
    const h = this.heap, top = h[0], end = h.pop();
    const less = (a, b) => a.time < b.time || (a.time === b.time && a.order < b.order);
    if (h.length) {
      h[0] = end;
      for (let i = 0; ;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && less(h[c], h[m])) m = c;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]]; i = m;
      }
    }
    return top;
  }
  run(until) {
    while (this.heap.length && this.heap[0].time <= until) { const e = this.pop(); this.now = e.time; e.fn(); }
    this.now = until;
  }
}

// Like a WebSocket: slow, jittery and sometimes frozen, but always in order.
class Link {
  constructor(clock, net, random) { Object.assign(this, { clock, net, random, free: 0, stall: 0 }); }
  send(fn) {
    const { net, random, clock } = this;
    if (net.stallChance && random() < net.stallChance) this.stall = clock.now + net.stallFor;
    let at = clock.now + net.rtt / 2000 + (random() * (net.jitter || 0)) / 1000;
    at = Math.max(at, this.free, this.stall);
    this.free = at;
    clock.at(at, fn);
  }
}

// --------------------------------------------------------------- one match

class Match {
  constructor(checker, { label, net, seed, record = false, careless = false }) {
    Object.assign(this, { checker, label, net, seed, record, careless });
    this.random = makeRandom(`${seed}:${label}`);
    this.clock = new Clock();
    this.clients = [];
    this.ops = [];
    this.history = [];
    this.historyBytes = 0;
    this.stats = { bytesDown: 0, bytesUp: 0, tickMs: 0, tickTimes: [], ticks: 0, snapshots: 0, wrong: 0, wrongPaths: new Map(), accepted: 0, lastAccepted: 0 };
    this.sizes = [];
    let tokens = 0;
    const { game } = checker;
    this.room = new Room(checker.def, {
      seed: `check-${seed}-${label}`, makeToken: () => `t${++tokens}`,
      hooks: {
        around: (l, fn, sim) => checker.around(l, fn, sim, 'server', this),
        error: (where, err, payload) => checker.crashed(where, err, payload, this, 'server'),
        secretFound: checker.secretFound,
        acted: (name, id, why) => this.acted(name, id, why),
        trace: record ? op => this.ops.push(op) : undefined,
      },
    });
    this.dt = game.dt;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.serverTick();
      this.clock.at(this.clock.now + this.dt, tick);
    };
    this.clock.at(this.dt, tick);
  }

  acted(name, id, why) {
    if (this.fuzzing) return;
    const c = this.checker.coverage[name];
    if (why === null) { c.ok++; this.stats.accepted++; this.stats.lastAccepted = this.clock.now; }
    else { c.no++; c.reasons[why] = (c.reasons[why] || 0) + 1; }
  }

  serverTick() {
    const t = this.checker.realNow();
    this.room.tick();
    const took = this.checker.realNow() - t;
    this.stats.tickMs += took;
    this.stats.tickTimes.push(took);
    this.stats.ticks++;
    const { state, tick } = this.room.sim;
    for (const [name, rule] of Object.entries(this.checker.game.invariants || {})) {
      let r;
      try { r = rule(state); } catch (e) { r = `threw ${e.message}`; }
      if (r === false || typeof r === 'string') {
        this.checker.findings.add('error', 'broken-rule', name, {
          title: `Your rule "${name}" was broken${typeof r === 'string' ? `: ${r}` : ''}`,
          detail: `Seen in "${this.label}" at ${(tick * this.dt).toFixed(1)}s.`,
          fix: this.fuzzing ? 'This happened while a cheater was sending made-up moves. Validate the payload in your action and call ctx.reject() if it is not allowed.' : 'Find which action or update() step lets the state reach this point.',
        });
      }
    }
    if (tick % this.checker.game.tickRate === 0) {
      this.sizes.push(JSON.stringify(pack(state)).length);
      this.checker.watchSecrets(this);
    }
    if (this.record && this.historyBytes < 60e6) {
      const s = JSON.stringify(pack(state));
      this.historyBytes += s.length;
      this.history.push(s);
    }
  }

  addClient({ bot = true } = {}) {
    const { checker, clock } = this;
    const n = this.clients.length;
    const c = { n, online: false, epoch: 0, token: undefined, refused: null };
    c.core = new ClientCore(checker.def, {
      send: text => this.up(c, text),
      onEvent: () => {},
      hooks: {
        around: (l, fn, sim) => checker.around(l, fn, sim, 'client', this),
        error: (where, err, payload) => checker.crashed(where, err, payload, this, 'client'),
        corrected: (a, b) => this.corrected(c, a, b),
      },
    });
    c.core.predictSeed = `guess-${n}`;
    const act = c.core.act.bind(c.core);
    c.core.act = (name, payload) => { checker.sample(name, payload); act(name, payload); };
    if (this.careless) {
      const real = c.core.act;
      c.core.act = (name, payload) => { if (this.random() < 0.6 / checker.game.tickRate) real(name, payload); };
      c.core.setInput = () => {};
    }
    const play = bot ? makeBot(checker.game, makeRandom(`${this.seed}:bot${n}`)) : null;
    // Real computers' clocks run very slightly fast or slow.
    const dt = this.dt * (1 + (this.random() - 0.5) * 0.004);
    const loop = () => {
      if (!this.running) return;
      if (c.online && c.core.ready) {
        if (play && !this.quiet) {
          try { play(c.core, clock.now); }
          catch (e) {
            checker.findings.add('error', 'bot-crashed', e.message, { title: `bot() crashed: ${e.message}`, where: checker.findings.where(e), fix: 'bot(state, me, ctx) must cope with every situation, including before a round starts and after it ends.' });
          }
        }
        c.core.step();
      }
      clock.at(clock.now + dt, loop);
    };
    clock.at(clock.now + this.random() * dt, loop);
    this.clients.push(c);
    this.connect(c);
    return c;
  }

  connect(c) {
    const epoch = ++c.epoch;
    c.upLink = new Link(this.clock, this.net, this.random);
    c.downLink = new Link(this.clock, this.net, this.random);
    c.serverSend = text => {
      this.stats.bytesDown += text.length;
      c.downLink.send(() => {
        if (c.epoch !== epoch) return;
        if (text.startsWith('{"t":"hi"')) { c.online = true; c.token = JSON.parse(text).token; }
        c.core.receive(text, this.clock.now);
      });
    };
    c.upLink.send(() => {
      if (c.epoch !== epoch) return;
      const slot = this.room.connect(c.serverSend, { token: c.token, name: `Bot ${c.n + 1}` });
      if (slot.error) { c.refused = slot; return; }
      c.slot = slot;
    });
  }

  up(c, text) {
    const epoch = c.epoch;
    this.stats.bytesUp += text.length;
    c.upLink.send(() => { if (c.epoch === epoch && c.slot) this.room.receive(c.slot, text); });
  }

  /** The connection dies: everything in flight is lost. */
  drop(c) {
    c.epoch++;
    c.online = false;
    if (c.slot) this.room.disconnect(c.slot, c.serverSend);
  }

  leave(c) {
    c.epoch++;
    c.online = false;
    if (c.slot) this.room.remove(c.slot);
  }

  corrected(c, before, after) {
    const st = this.stats;
    st.snapshots++;
    const { me, game } = c.core;
    let mine = false;
    const visit = (a, b, path, own) => {
      if (typeof b === 'number' && typeof a === 'number') {
        if (Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b))) return;
      } else if (isObj(a) && isObj(b)) {
        for (const k of Object.keys(b)) visit(a[k], b[k], `${path}.${k}`, own || k === me);
        return;
      } else if (a === b || (a == null && b == null)) return;
      if (!own) return;
      if (game.smooth.includes(path.split('.').pop())) mine = true;
      const g = general(path);
      st.wrongPaths.set(g, (st.wrongPaths.get(g) || 0) + 1);
    };
    visit(before, after, 'state', false);
    if (mine) st.wrong++;
  }

  run(seconds) { this.clock.run(this.clock.now + seconds); }

  /** Let everything settle, then every screen must match the server. */
  finish() {
    this.quiet = true;
    for (const c of this.clients) if (c.online) c.core.setInput(defaultInput(this.checker.game));
    this.run(4);
    this.running = false;
    this.room.broadcast();
    this.clock.run(this.clock.now + 30);
    for (const c of this.clients) {
      if (!c.online || !c.core.base) continue;
      let truth;
      try { truth = JSON.parse(JSON.stringify(pack(this.room.sim.viewFor(c.core.me)))); } catch { continue; }
      const d = firstDifference(truth, c.core.base.s);
      if (d) {
        this.checker.findings.add('error', 'out-of-sync', general(d.path), {
          title: `Player ${c.n + 1} ended up seeing something different at ${d.path}`,
          detail: `Server has ${short(d.a)}, player sees ${short(d.b)} (in "${this.label}").`,
          fix: 'If view() is defined, it must depend only on state and playerId.',
        });
      }
    }
  }
}

const short = v => { const s = JSON.stringify(v) ?? 'nothing'; return s.length > 60 ? `${s.slice(0, 57)}...` : s; };

// -------------------------------------------------------------- the checker

const SECRET_KEY = /^(hands?|deck|drawPile|secret\w*|hidden\w*|role|roles|answer|answers|password|solution)$/i;
const TURN_KEY = /^it$|turn|current|active|host|leader|dealer|drawer|judge/i;
const ORDER_KEY = /order|queue|seat|turns|lineup|rotation/i;
const PAST_KEY = /last|prev|past|winner|history|log/i;

// Counts and blanks reveal nothing. Real contents do.
const revealing = v => (isObj(v) ? Object.values(v).some(revealing) : typeof v === 'string' ? v !== '' && !/^(\?+|hidden|secret|unknown|back)$/i.test(v) : false);
const revealingIn = v => (isObj(v) ? Object.values(v).some(x => typeof x === 'number' || revealingIn(x)) || revealing(v) : revealing(v));

class Checker {
  constructor(def, { seed = 1, gameFile } = {}) {
    this.def = def;
    this.seed = seed;
    this.findings = new Findings(gameFile);
    this.game = prepareGame(def);
    this.depth = 0;
    this.scenarios = [];
    this.coverage = Object.fromEntries(Object.keys(this.game.actions).map(k => [k, { ok: 0, no: 0, reasons: {} }]));
    this.samples = {};
    this.secretFound = new Set();
    this.viewHides = false;
    this.visible = new Set();
    this.leaks = new Map();
    this.hiddenAtTimes = new Set();
    this.viewCalls = 0;
    const now = performance.now.bind(performance);
    this.realNow = now;
  }

  sample(name, payload) {
    const list = (this.samples[name] ||= []);
    if (list.length < 30) list.push(payload);
  }

  // Wraps every call into the game's own code.
  around(label, fn, sim, side, match) {
    const isView = label === 'view' || label === 'secret';
    const spot = isView && this.viewCalls++ % 10 === 0;
    const before = spot ? JSON.stringify(sim.state) : null;
    this.depth++;
    let result;
    try { result = fn(); } finally { this.depth--; }
    if (typeof result?.then === 'function') {
      result.catch?.(() => {});
      this.findings.add('error', 'async', label, { title: `${label} is async`, fix: 'Rules must finish straight away. Remove async/await, and use ctx.time for delays.' });
    }
    if (isView) {
      if (spot && JSON.stringify(sim.state) !== before) {
        this.findings.add('error', 'view-changes-state', 'view', {
          title: 'view() changes the real game state', fix: 'Build and return a copy: return { ...state, deck: undefined, players: Object.fromEntries(...) }.',
        });
      }
      return result;
    }
    if (side === 'server') {
      const state = label === 'setup' ? result : sim.state;
      if (label !== 'setup' && isObj(result) && result !== state && !Array.isArray(result)) {
        const keys = Object.keys(state);
        if (keys.length && keys.every(k => k in result)) {
          this.findings.add('error', 'returned-new-state', label, { title: `${label} returns a new state, which is ignored`, fix: 'Change the state you are given (state.score += 1) instead of returning a new one.' });
        }
      }
      const bad = findBadValue(state);
      if (bad) {
        const [title, fix] = BAD_TEXT[bad.kind](bad);
        this.findings.add('error', bad.kind === 'shared' ? 'shared-object' : 'bad-state', general(bad.path), {
          title, detail: `Happened in ${label} during "${match.label}".`, fix: match.fuzzing ? `${fix} A cheater's made-up move caused this, so check the payload's type first.` : fix,
        });
        if (bad.kind === 'cycle') throw new StopScenario();
      }
    }
    return result;
  }

  crashed(where, err, payload, match, side) {
    if (err instanceof StopScenario) throw err;
    const at = this.findings.where(err);
    if (match.fuzzing) {
      this.findings.add('warning', 'crash-on-bad-move', where, {
        title: `${where} crashes on a made-up move: ${err.message}`, where: at,
        detail: `Payload was ${short(payload)}. The move was undone, so nobody else noticed.`,
        fix: 'Check the payload first: if (!valid) ctx.reject("reason").',
      });
      return;
    }
    if (side === 'client') {
      this.findings.add('warning', 'crash-in-prediction', `${where}${err.message}`, {
        title: `${where} crashes when a player's own device runs it: ${err.message}`, where: at,
        fix: this.game.view ? 'view() hides something this code reads. Handle it being missing, or set predict: false.' : 'Handle this case safely.',
      });
      return;
    }
    this.findings.add('error', 'crash', `${where}${err.message}${at}`, {
      title: `${where} crashed: ${err.message}`, where: at, detail: `First seen in "${match.label}" with ${match.room?.slots.size ?? 0} player(s).`,
      fix: where === 'the game' ? 'This may be a bug in playsync itself. Please report it with your game file.' : where === 'view' ? 'view() must work for every player at any time.' : 'Handle the case where a player, item or round does not exist (yet, or any more).',
    });
  }

  match(label, net, options, fn) {
    let m;
    const result = { name: label, ok: true };
    const before = this.findings.list().filter(f => f.level === 'error').length;
    try {
      m = new Match(this, { label, net, seed: this.seed, ...options });
      fn(m);
      m.finish();
    } catch (e) {
      if (!(e instanceof StopScenario)) this.crashed(m ? 'the game' : 'setup', e, null, m || { label }, 'server');
    }
    if (m) {
      m.running = false;
      const s = m.stats, sec = Math.max(1, m.clock.now), n = Math.max(1, m.clients.length);
      Object.assign(result, {
        players: m.clients.length, simulatedSeconds: Math.round(s.ticks * m.dt), rtt: net.rtt,
        kbPerSecond: +(s.bytesDown / n / Math.max(1, s.ticks * m.dt) / 1024).toFixed(1), tickMs: +(s.tickMs / Math.max(1, s.ticks)).toFixed(2),
      });
      void sec;
    }
    result.ok = this.findings.list().filter(f => f.level === 'error').length === before;
    this.scenarios.push(result);
    return m;
  }

  run() {
    const { game, findings } = this;
    const crowd = Math.min(4, game.maxPlayers);
    const reports = {};
    const untrap = installTraps(() => this.depth > 0, (label, fix) => {
      // Finding the line is slow, and the first few hundred uses tell us enough.
      if ((reports[label] = (reports[label] || 0) + 1) > 300) return;
      const at = findings.where(new Error());
      findings.add('error', 'not-shared', `${label}${at}`, {
        title: `${label} gives a different answer on every device`, where: at, fix,
      });
    });
    try {
      this.staticChecks();

      this.match('one player alone', { rtt: 40 }, {}, m => { m.addClient(); m.run(10); });

      const main = this.match('normal internet', { rtt: 80, jitter: 20 }, { record: true }, m => {
        for (let i = 0; i < crowd; i++) m.addClient();
        m.run(5);
        m.run(40);
      });
      if (main?.room) { this.checkReplay(main); this.checkGrowth(main); this.checkStuck(main); }

      // Most games are only won after several minutes.
      // Skip it if the match above was cut short, or if the game is so slow that
      // this would take minutes. The middle value ignores hiccups of this computer,
      // so the same game gets the same report on a fast or a busy one.
      const times = main?.stats.tickTimes.sort((a, b) => a - b) ?? [];
      const playedOn = times.length * (main?.dt ?? 0) > 40;
      if (main?.room && playedOn && times[times.length >> 1] < 8) this.match('a long game', { rtt: 80, jitter: 20 }, {}, m => {
        for (let i = 0; i < Math.min(3, crowd); i++) m.addClient();
        // Limited by amount of data, not by the clock, so results never vary.
        const size = () => m.sizes.reduce((a, b) => a + b, 0);
        for (let i = 0; i < 24 && size() < 4e6; i++) m.run(10);
      });

      // Good bots may never lose, so "play again" would go untested. If a move is
      // still unproven, play on with people who mostly stand around.
      if (Object.values(this.coverage).some(c => !c.ok)) {
        this.match('careless players', { rtt: 80, jitter: 20 }, { careless: true }, m => {
          for (let i = 0; i < Math.min(2, crowd); i++) m.addClient();
          for (let i = 0; i < 24 && Object.values(this.coverage).some(c => !c.ok); i++) m.run(10);
        });
      }

      if (game.predict && crowd > 1) {
        const m = this.match('steady 120 ms delay', { rtt: 120 }, {}, x => { for (let i = 0; i < Math.min(3, crowd); i++) x.addClient(); x.run(20); });
        if (m) this.checkPrediction(m);
      }

      this.match('bad wifi', { rtt: 250, jitter: 100, stallChance: 0.002, stallFor: 1.2 }, {}, m => {
        for (let i = 0; i < Math.min(3, crowd); i++) m.addClient();
        m.run(25);
      });

      if (game.maxPlayers > 1) {
        this.match('joining, dropping and leaving', { rtt: 80, jitter: 20 }, {}, m => this.churn(m, crowd));
        const n = Math.min(16, game.maxPlayers);
        const full = this.match(`full room (${n} players)`, { rtt: 80, jitter: 20 }, {}, m => { for (let i = 0; i < n; i++) m.addClient(); m.run(12); });
        if (full) this.checkCost(full);
      }
      this.match('cheater sending made-up moves', { rtt: 60 }, {}, m => this.cheat(m));
      this.checkCoverage();
      this.checkSecretSetup();
    } finally { untrap(); }

    const list = findings.list();
    const errors = list.filter(f => f.level === 'error').length;
    return { game: game.name, ok: errors === 0, errors, warnings: list.length - errors, seed: this.seed, scenarios: this.scenarios, findings: list, notes: this.notes() };
  }

  staticChecks() {
    if (this.game.reconnectSeconds < 3) {
      this.findings.add('warning', 'lost-seat', 'x', { title: `reconnectSeconds is ${this.game.reconnectSeconds}, so a brief wifi drop or a page reload loses the player's seat`, fix: 'Use 10 or more.' });
    }
    for (const [k, spec] of Object.entries(this.game.input)) {
      if (typeof spec.default === 'number' && (spec.min === undefined || spec.max === undefined)) {
        this.findings.add('warning', 'unlimited-input', k, {
          title: `input.${k} has no limits, so a cheater can send 999999`, fix: `Write ${k}: { default: ${spec.default}, min: -1, max: 1 } with your real range.`,
        });
      }
    }
  }

  // Compares the truth with what each player was sent, once a second.
  watchSecrets(m) {
    const truth = pack(m.room.sim.state);
    for (const slot of [...m.room.slots.values()].slice(0, 3)) {
      if (!slot.sent || !slot.send) continue; // dropped players hold an old copy
      const me = slot.id, seen = slot.sent.s;
      if (this.game.view && firstDifference(truth, seen)) this.viewHides = true;
      const list = isObj(seen?.players) && !Array.isArray(seen.players) ? seen.players : {};
      for (const [id, p] of Object.entries(list)) {
        if (id === me || !isObj(p)) continue;
        for (const k of Object.keys(p)) if (!firstDifference(p[k], truth.players?.[id]?.[k]) && p[k] !== null) this.visible.add(k);
      }
      const visit = (real, v, path, key, mine) => {
        if (key && !mine && SECRET_KEY.test(key) && !this.game.publicKeys.includes(key) && revealingIn(real)) {
          const p = general(path);
          if (!revealingIn(v)) this.hiddenAtTimes.add(p);
          else if (!this.leaks.has(p)) this.leaks.set(p, { key, who: slot.player.name, value: v });
          return;
        }
        if (isObj(real)) for (const k of Object.keys(real)) visit(real[k], v?.[k], `${path}.${k}`, k, mine || k === me || real[k]?.id === me);
      };
      visit(truth, seen, 'state', null, false);
    }
  }

  checkSecretSetup() {
    const { game, findings } = this;
    for (const [path, { key, who, value }] of this.leaks) {
      // Hidden sometimes and shown at others means it is revealed on purpose.
      if (this.hiddenAtTimes.has(path)) continue;
      findings.add('error', 'secret-leak', path, {
        title: `Every player's device receives ${path}`,
        detail: `${who} was sent ${short(value)}. Hiding it on screen is not enough: anyone can open the browser tools and read it.`,
        fix: `Add secret: ['${path.slice(6).replace('<player>', '*')}'] to the game, and playsync will hide it from everyone but its owner. If it really is public, set publicKeys: ['${key}'].`,
      });
    }
    if (Array.isArray(game.secret)) {
      for (const p of game.secret) {
        if (!this.secretFound.has(p)) findings.add('error', 'secret-not-found', p, { title: `secret: '${p}' never matched anything, so it hides nothing`, fix: 'Check the spelling against the state. Use * for "any player", as in players.*.hand.' });
      }
    }
    if (game.view && !this.viewHides) {
      findings.add('error', 'view-hides-nothing', 'x', { title: 'view() gives every player the whole state', fix: 'List the hidden parts in secret: [...] instead of view(), or remove view() if the game has no secrets.' });
    }
  }

  notes() {
    const { game } = this, out = [];
    if (!game.secret && !game.view) out.push('Nothing is marked secret, so every player can read the whole state with browser tools. If the game has hidden cards, roles or answers, list them in secret: [...].');
    const shown = [...this.visible].sort();
    if ((game.secret || game.view) && shown.length) out.push(`Players can read these about each other: ${shown.join(', ')}. If any of them should be private, it is leaking.`);
    return out;
  }

  // Same moves again must give the same game. If not, something outside
  // the state is affecting it.
  checkReplay(m) {
    if (this.findings.list().some(f => f.id === 'not-shared')) return;
    const replay = tweak => {
      const sim = new Sim(this.game, { seed: m.room.sim.seed, hooks: {} });
      const states = [];
      sim.setup();
      for (const op of m.ops) {
        if (op.join) sim.join({ ...op.join });
        else if (op.leave) sim.leave(op.leave);
        else if (op.connected) sim.players = sim.players.map(p => (p.id === op.connected[0] ? { ...p, connected: op.connected[1] } : p));
        else {
          const moves = structuredClone(op.moves);
          if (tweak) for (const mv of Object.values(moves)) if (mv.input) tweak(mv.input);
          sim.step(moves);
          if (states.length < m.history.length) states.push(JSON.stringify(pack(sim.state)));
        }
      }
      return states;
    };
    let again;
    try { again = replay(); } catch { return; }
    const i = again.findIndex((s, n) => s !== m.history[n]);
    if (i >= 0) {
      const d = firstDifference(JSON.parse(m.history[i]), JSON.parse(again[i]));
      this.findings.add('error', 'outside-state', d ? general(d.path) : 'order', {
        title: `The same moves gave a different game${d ? ` (first at ${d.path})` : ''}`,
        detail: d ? `First time ${short(d.a)}, second time ${short(d.b)}, ${(i * this.game.dt).toFixed(1)}s in.` : undefined,
        fix: 'Something is remembered outside the state, such as a `let` at the top of the game file. All rooms share those variables. Move it into the state returned by setup().',
      });
      return;
    }
    const keys = Object.keys(this.game.input);
    for (const k of keys) {
      const plain = this.game.input[k].default;
      const used = m.ops.some(o => o.moves && Object.values(o.moves).some(v => v.input && v.input[k] !== plain));
      if (!used) {
        this.findings.add('error', 'untested-input', k, { title: `input.${k} was never used in testing`, fix: 'Make bot() use it, so it gets tested.' });
        continue;
      }
      const without = replay(input => { input[k] = plain; });
      if (without.every((s, n) => s === m.history[n])) {
        this.findings.add('warning', 'input-does-nothing', k, { title: `input.${k} never changed anything`, fix: 'Read it in update() as inputs[id].' + k + ', or remove it.' });
      }
    }
  }

  checkGrowth(m) {
    const s = m.sizes;
    if (s.length < 20) return;
    const early = s[Math.floor(s.length / 4)], late = s[s.length - 1];
    if (late > early * 2.5 && late - early > 4000) {
      const state = m.room.sim.state;
      const biggest = Object.keys(state).sort((a, b) => JSON.stringify(state[b] ?? 0).length - JSON.stringify(state[a] ?? 0).length)[0];
      this.findings.add('warning', 'state-grows', biggest, {
        title: `The state keeps growing (${(early / 1024).toFixed(1)} KB to ${(late / 1024).toFixed(1)} KB in ${s.length}s)`,
        detail: `The biggest part is state.${biggest}.`, fix: 'Remove things that are finished, such as old bullets, effects or log lines.',
      });
    }
  }

  checkStuck(m) {
    const s = m.stats, end = m.clock.now - 34; // minus the settling time
    if (s.accepted && s.lastAccepted < end * 0.5 && !this.game.update) {
      this.findings.add('warning', 'game-stops', 'x', {
        title: `Nobody could make a move after ${s.lastAccepted.toFixed(0)}s`,
        fix: 'If the game ended, add a way to play again and have bot() use it. If not, it is stuck: check whose turn it is.',
      });
    }
  }

  checkPrediction(m) {
    const { snapshots, wrong, wrongPaths } = m.stats;
    const share = snapshots ? wrong / snapshots : 0;
    this.scenarios.at(-1).correctionsPercent = Math.round(share * 100);
    if (share > 0.25) {
      const worst = [...wrongPaths].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).join(', ');
      this.findings.add('warning', 'jittery', 'x', {
        title: `A player's own movement was corrected in ${Math.round(share * 100)}% of updates`, detail: `Mostly ${worst}.`,
        fix: 'Movement should depend on that player\'s own input and state. Heavy pushing between players, or randomness in movement, causes this.',
      });
    }
  }

  checkCost(m) {
    const r = this.scenarios.at(-1);
    if (r.kbPerSecond > 60) {
      this.findings.add('warning', 'too-much-data', 'x', {
        title: `Each player downloads ${r.kbPerSecond} KB/s in a full room`,
        fix: 'Keep things in objects keyed by id rather than arrays that shift, and leave out anything the screen can work out for itself.',
      });
    }
    if (r.tickMs > this.game.dt * 1000 * 0.4) {
      this.findings.add('warning', 'slow-update', 'x', { title: `Each tick takes ${r.tickMs} ms of the ${(this.game.dt * 1000).toFixed(0)} ms available`, fix: 'Do less per tick, or lower tickRate.' });
    }
  }

  churn(m, crowd) {
    const { game, findings } = this;
    const gone = [];
    const checkGone = () => {
      for (const id of gone) {
        const state = m.room.sim.state;
        if (isObj(state.players) && !Array.isArray(state.players) ? Object.hasOwn(state.players, id) : Array.isArray(state.players) && state.players.some(p => p === id || p?.id === id)) {
          findings.add('error', 'ghost-player', 'players', { title: 'A player who left is still in state.players', fix: 'Remove them in leave(state, playerId).' });
        }
        const visit = (v, path, key) => {
          if (PAST_KEY.test(key)) return;
          if (v === id && (TURN_KEY.test(key) || ORDER_KEY.test(key))) {
            findings.add('error', 'waiting-for-ghost', general(path), {
              title: `${path} still points to a player who left`, detail: 'Everyone else would wait for them forever.', fix: ORDER_KEY.test(key) ? 'In leave(), take them out of this list, and keep the turn position pointing at the right person.' : 'In leave(), pass it to the next player.',
            });
          } else if (isObj(v)) for (const k of Object.keys(v)) visit(v[k], `${path}.${k}`, Array.isArray(v) ? key : k);
        };
        visit(state, 'state', '');
      }
    };
    const present = () => m.clients.filter(c => c.slot && m.room.slots.has(c.slot.id) && c.online);
    for (let i = 0; i < crowd; i++) { m.addClient(); m.run(3); }

    const [dropper] = present();
    if (dropper) {
      const id = dropper.core.me;
      m.drop(dropper); m.run(Math.min(2, game.reconnectSeconds / 2)); m.connect(dropper); m.run(3);
      if (dropper.core.me !== id) findings.add('error', 'playsync-bug', 'x', { title: 'A player who reconnected did not get their seat back', fix: 'This is a bug in playsync, please report it.' });
    }
    // Leave one by one, so whoever holds the turn is certain to be hit.
    for (const c of present().slice(0, -1)) {
      gone.push(c.core.me);
      m.leave(c); m.run(1.5); checkGone();
    }
    const late = m.addClient(); m.run(3);
    if (late.refused) this.scenarios.note = late.refused.message;
    // Someone's battery dies: no goodbye, they just vanish.
    if (late.slot) { gone.push(late.slot.id); m.drop(late); m.run(game.reconnectSeconds + 2); checkGone(); }
    // The last person leaves, then someone opens the old link.
    for (const c of present()) { gone.push(c.core.me); m.leave(c); }
    m.run(1);
    m.addClient(); m.addClient(); m.run(5);
    checkGone();
  }

  cheat(m) {
    const { game } = this;
    for (let i = 0; i < Math.min(2, game.maxPlayers); i++) m.addClient({ bot: i > 0 });
    m.run(1);
    m.fuzzing = true;
    const cheater = m.clients[0];
    if (!cheater.slot) return;
    const shared = [Object.prototype, Object, Array.prototype, Function.prototype, Object.prototype.toString];
    const names0 = shared.map(o => new Set(Object.getOwnPropertyNames(o)));
    const r = m.random;
    const junk = [null, true, -1, 0, 1e15, -1e15, 0.5, '', 'constructor', '__proto__', 'toString', 'x'.repeat(500), [], {}, [null], { id: null }, { x: 'a' }, 'p1', 'p2', 'p999'];
    const pick = l => l[Math.floor(r() * l.length)];
    const spoil = v => {
      if (!isObj(v) || r() < 0.2) return pick(junk);
      const out = structuredClone(v), keys = Object.keys(out);
      if (keys.length) out[pick(keys)] = pick(junk);
      return out;
    };
    for (const t of ['', '{', 'null', '[]', '5', '{"t":"f"}', '{"t":"f","n":"1"}', '{"t":"join"}', '{"t":"f","n":1e99}']) m.room.receive(cheater.slot, t);
    const names = Object.keys(game.actions);
    for (let i = 0; i < 400; i++) {
      const input = {};
      for (const k of Object.keys(game.input)) input[k] = pick(junk);
      const actions = names.length ? Array.from({ length: 3 }, () => {
        const name = pick([...names, 'constructor', 'nope']);
        return [name, spoil(pick(this.samples[name] || [null]))];
      }) : [];
      m.room.receive(cheater.slot, JSON.stringify({ t: 'f', n: cheater.slot.received + 1, i: input, a: actions }));
      m.run(m.dt);
    }
    shared.forEach((o, i) => {
      for (const k of Object.getOwnPropertyNames(o)) {
        if (names0[i].has(k)) continue;
        delete o[k];
        this.findings.add('error', 'cheater-breaks-server', k, {
          title: `A made-up id let a cheater write "${k}" into JavaScript itself, affecting every room`,
          fix: 'Before using an id from a payload as a key, check it: if (!Object.hasOwn(state.players, target)) ctx.reject("no such player").',
        });
      }
    });
  }

  checkCoverage() {
    for (const [name, c] of Object.entries(this.coverage)) {
      if (c.ok) continue;
      const top = Object.entries(c.reasons).sort((a, b) => b[1] - a[1])[0];
      this.findings.add('error', 'untested-action', name, {
        title: c.no ? `actions.${name} was tried ${c.no} times and never worked` : `actions.${name} was never tried`,
        detail: top ? `Most common refusal: "${top[0]}".` : undefined,
        fix: this.game.bot ? 'Make bot() use it in a situation where it is allowed.' : 'Add bot(state, me, ctx) that returns { input, actions: [["' + name + '", payload]] } and plays the game sensibly.',
      });
    }
  }
}

class StopScenario extends Error {}

/** Check a game's rules. Returns { ok, errors, warnings, scenarios, findings }. */
export function check(def, options) {
  return new Checker(def, options).run();
}

export function formatReport(r) {
  const out = [`\nplaysync check: ${r.game}\n`];
  for (const s of r.scenarios) {
    const facts = s.players ? `${s.players} player${s.players > 1 ? 's' : ''}, ${s.simulatedSeconds}s, ${s.kbPerSecond} KB/s each${s.correctionsPercent === undefined ? '' : `, ${s.correctionsPercent}% corrected`}` : '';
    out.push(`  ${s.ok ? 'ok  ' : 'FAIL'}  ${s.name.padEnd(34)} ${facts}`);
  }
  out.push('');
  for (const f of r.findings) {
    out.push(`${f.level === 'error' ? 'ERROR' : 'WARNING'} [${f.id}] ${f.title}`);
    if (f.where) out.push(`  where: ${f.where}`);
    if (f.detail) out.push(`  what:  ${f.detail}`);
    out.push(`  fix:   ${f.fix}`, '');
  }
  if (r.untestedLines?.length) {
    const l = r.untestedLines;
    out.push('NOTE These lines never ran, or only in part, so they are not fully tested. If they matter, make bot() reach them:');
    for (const x of l.slice(0, 8)) out.push(`  ${x.from === x.to ? `line ${x.from}` : `lines ${x.from}-${x.to}`}: ${x.code}`);
    if (l.length > 8) out.push(`  and ${l.length - 8} more places`);
    out.push('');
  }
  for (const n of r.notes || []) out.push(`NOTE ${n}`, '');
  out.push(r.ok
    ? `PASSED${r.warnings ? ` with ${r.warnings} warning${r.warnings > 1 ? 's' : ''}` : ''}. This tests the rules. Now open the playtest page to check how it looks and feels.`
    : `FAILED: ${r.errors} error${r.errors > 1 ? 's' : ''}, ${r.warnings} warning${r.warnings === 1 ? '' : 's'}. Fix these and run it again.`);
  return out.join('\n');
}
