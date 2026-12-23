import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { diff, patch, makeRandom, pack } from '../src/util.js';
import { cleanInput, cleanPayload, prepareGame } from '../src/game.js';
import { Room } from '../src/room.js';
import { ClientCore } from '../src/client-core.js';
import { startServer } from '../src/server.js';

const template = fileURLToPath(new URL('../template/public/game.js', import.meta.url));
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await wait(10); } };

test('diff then patch rebuilds any JSON value', () => {
  const r = makeRandom(7);
  const make = d => {
    const k = Math.floor(r() * (d ? 6 : 4));
    if (k === 0) return Math.floor(r() * 5);
    if (k === 1) return r() < 0.5;
    if (k === 2) return null;
    if (k === 3) return 'ab'[Math.floor(r() * 2)];
    if (k === 4) return Array.from({ length: Math.floor(r() * 5) }, () => make(d - 1));
    return Object.fromEntries(Array.from({ length: Math.floor(r() * 5) }, () => ['abcde'[Math.floor(r() * 5)], make(d - 1)]));
  };
  for (let i = 0; i < 5000; i++) {
    const a = make(4), b = make(4);
    const d = diff(a, b);
    assert.deepEqual(patch(structuredClone(a), d && JSON.parse(JSON.stringify(d))), b);
  }
});

test('untrusted input and payloads are cleaned', () => {
  const g = prepareGame({ setup() {}, join() {}, leave() {}, update() {}, input: { go: false, x: { default: 0, min: -1, max: 1 }, s: 'a' } });
  assert.deepEqual(cleanInput(g, { go: 1, x: 99, s: 5, extra: 1 }), { go: false, x: 1, s: 'a' });
  assert.deepEqual(cleanInput(g, { x: NaN }), { go: false, x: 0, s: 'a' });
  assert.deepEqual(cleanInput(g, null), { go: false, x: 0, s: 'a' });
  const evil = JSON.parse('{"a":1,"__proto__":{"admin":true},"constructor":2}');
  const c = cleanPayload(evil);
  assert.deepEqual(Object.keys(c), ['a']);
  assert.equal(c.admin, undefined);
});

const counter = {
  setup: () => ({ n: 0, players: {} }),
  join(s, p) { s.players[p.id] = { x: 0 }; }, leave(s, id) { delete s.players[id]; },
  input: { x: { default: 0, min: -1, max: 1 } },
  update(s, inputs) { for (const id in s.players) s.players[id].x += inputs[id].x; },
  actions: { add(s, id, by, ctx) { if (by === 13) { s.n = 999; ctx.reject('unlucky'); } s.n += by; ctx.emit('added', by); } },
};
function pair(def = counter) {
  let t = 0;
  const events = [];
  const room = new Room(def, { seed: 's', makeToken: () => `t${++t}` });
  const c = { up: [], down: [], online: true };
  c.core = new ClientCore(def, { send: x => c.up.push(x), onEvent: (n, d) => events.push([n, d]) });
  c.connect = token => { c.send = x => c.down.push(x); c.slot = room.connect(c.send, { token }); };
  c.flushUp = () => { for (const x of c.up.splice(0)) room.receive(c.slot, x); };
  c.flushDown = () => { for (const x of c.down.splice(0)) c.core.receive(x); };
  c.connect();
  c.flushDown();
  return { room, c, events };
}

test('own movement shows at once and matches the server later', () => {
  const { room, c } = pair();
  c.core.setInput({ x: 1 });
  for (let i = 0; i < 5; i++) c.core.step();
  assert.equal(c.core.state.players.p1.x, 5);
  assert.equal(room.sim.state.players.p1.x, 0);
  c.flushUp();
  for (let i = 0; i < 5; i++) room.tick();
  c.flushDown();
  assert.equal(room.sim.state.players.p1.x, 5);
  assert.equal(c.core.state.players.p1.x, 5);
  assert.equal(c.core.pending.length, 0);
});

test('actions run exactly once across a dropped connection', () => {
  for (const lostOnTheWay of [true, false]) {
    const { room, c, events } = pair();
    c.core.act('add', 5);
    c.core.step();
    if (lostOnTheWay) c.up.length = 0; else c.flushUp();
    room.disconnect(c.slot, c.send);
    room.tick();
    c.down.length = 0;                 // the confirmation is lost too
    c.connect(c.slot.token);
    c.flushDown(); c.flushUp();
    room.tick(); room.tick(); c.flushDown();
    assert.equal(room.sim.state.n, 5);
    assert.equal(c.core.state.n, 5);
    assert.equal(c.core.me, 'p1');
    assert.ok(events.filter(e => e[0] === 'added').length <= 1);
  }
});

test('a rejected action leaves no trace and tells only its sender', () => {
  const { room, c, events } = pair();
  c.core.act('add', 13); c.core.step(); c.flushUp(); room.tick(); c.flushDown();
  assert.equal(room.sim.state.n, 0);
  assert.equal(c.core.state.n, 0);
  assert.deepEqual(events, [['$reject', { action: 'add', reason: 'unlucky' }]]);
});

test('hidden information and its random seed never leave the server', () => {
  const secret = {
    ...counter, setup: () => ({ n: 0, code: 'XYZZY', players: {} }),
    view: s => ({ n: s.n, players: s.players }),
  };
  let sent = '';
  const room = new Room(secret, { seed: 'PRIVATESEED', makeToken: () => 't' });
  room.connect(x => { sent += x; });
  for (let i = 0; i < 30; i++) room.tick();
  assert.ok(sent.length > 50);
  assert.doesNotMatch(sent, /XYZZY|PRIVATESEED/);
});

test('real server: join, sync, refuse bad traffic, reconnect, leave', async t => {
  const s = await startServer({ gameFile: template, port: 0, log: () => {} });
  t.after(() => s.close());
  const http = p => fetch(`http://localhost:${s.port}${p}`);
  assert.equal((await http('/')).status, 200);
  assert.equal((await http('/playsync/client.js')).status, 200);
  for (const p of ['/playsync/server.js', '/..%2f..%2fpackage.json', '/..%5c..%5cpackage.json', '/.git/config', '/playtest', '/%', '/a%00b']) {
    assert.ok([400, 404].includes((await http(p)).status), p);
  }
  const open = (hello) => {
    const ws = new WebSocket(`ws://localhost:${s.port}/playsync/socket`);
    const o = { ws, msgs: [], closed: false };
    ws.on('open', () => ws.send(typeof hello === 'string' ? hello : JSON.stringify({ t: 'join', room: 'abc', ...hello })));
    ws.on('message', m => o.msgs.push(JSON.parse(m)));
    ws.on('close', () => { o.closed = true; });
    ws.on('error', () => {});
    return o;
  };
  const a = open({ name: '<b>Ann</b>' }), b = open({});
  await until(() => a.msgs.length > 1 && b.msgs.length > 1);
  const room = s.rooms.get('ABC');
  assert.equal(room.slots.size, 2);
  assert.ok(![...room.slots.values()].some(x => /[<>]/.test(x.player.name)));
  const id = a.msgs[0].you;
  a.ws.terminate();
  await until(() => room.connectedCount === 1);
  const again = open({ token: a.msgs[0].token });
  await until(() => again.msgs.length);
  assert.equal(again.msgs[0].you, id);
  assert.equal(again.msgs[0].resumed, true);
  const bad = open('not json');
  await until(() => bad.closed);
  const worse = open({ room: '../../x' });
  await until(() => worse.closed);
  assert.equal(worse.msgs[0].code, 'bad-room');
  const flood = open({});
  await until(() => flood.msgs.length);
  for (let i = 0; i < 2000; i++) if (flood.ws.readyState === 1) flood.ws.send('{"t":"f","n":1}');
  await until(() => flood.closed);
  b.ws.send('{"t":"leave"}');
  await until(() => !room.slots.has(b.msgs[0].you));
});

test('room is full, quick match fills then opens another', async t => {
  const s = await startServer({ gameFile: template, port: 0, log: () => {} });
  t.after(() => s.close());
  const join = room => new Promise(done => {
    const ws = new WebSocket(`ws://localhost:${s.port}/playsync/socket`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', room })));
    ws.once('message', m => done(JSON.parse(m)));
  });
  for (let i = 0; i < 8; i++) assert.equal((await join('F')).t, 'hi');
  assert.equal((await join('F')).code, 'full');
  const rooms = new Set();
  for (let i = 0; i < 9; i++) rooms.add((await join('quick')).room);
  assert.equal(rooms.size, 2);
  assert.ok(!rooms.has('F'));
});

test('guessed random results and ids survive arriving late', () => {
  const def = {
    ...counter,
    setup: () => ({ n: 0, things: {}, coin: 0, timer: 0, players: {} }),
    actions: { roll(s, id, by, ctx) { s.things[ctx.id()] = ctx.random(); s.timer = 1; } },
    update(s, _, ctx) { if (s.timer) { s.timer = 0; s.coin = ctx.random(); s.things[ctx.id()] = 1; } },
  };
  const { room, c } = pair(def);
  c.core.act('roll');
  c.core.step();
  const guess = JSON.stringify(pack(c.core.state));
  for (let i = 0; i < 7; i++) room.tick(); // the server is well past the tick it was meant for
  c.flushUp(); room.tick(); c.flushDown();
  assert.equal(JSON.stringify(pack(room.sim.state)), guess);
  assert.equal(JSON.stringify(pack(c.core.state)), guess);
});

test('secret paths are hidden from everyone but the owner', () => {
  const def = {
    ...counter, update: undefined, secret: ['deck', 'players.*.held', 'code'],
    setup: () => ({ deck: ['QQQ'], code: 'ZZZ', players: {} }),
    join(s, p) { s.players[p.id] = { held: [`HELD-${p.id}`], lives: 3 }; },
  };
  const room = new Room(def, { seed: 'SEED', makeToken: () => `${Math.random()}` });
  let one = '', two = '';
  room.connect(x => { one += x; }); room.connect(x => { two += x; });
  room.tick();
  assert.match(one, /HELD-p1/); assert.doesNotMatch(one, /HELD-p2|QQQ|ZZZ|SEED/);
  assert.match(two, /HELD-p2/); assert.doesNotMatch(two, /HELD-p1|QQQ|ZZZ|SEED/);
  assert.deepEqual(room.sim.state.players.p1.held, ['HELD-p1']);
  assert.equal(room.sim.viewFor('p1').players.p2.held, 1);
});
