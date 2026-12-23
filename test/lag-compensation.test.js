import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/room.js';
import { ClientCore } from '../src/client-core.js';

// A target that keeps changing direction, and a shooter with perfect aim at
// whatever their screen shows, 200 ms away from the server.
function play(lagCompensation) {
  let hits = 0, shots = 0;
  const def = {
    lagCompensation, input: { x: { default: 0, min: -1, max: 1 } },
    setup: () => ({ players: {} }),
    join(s, p) { s.players[p.id] = { x: 400 }; }, leave(s, id) { delete s.players[id]; },
    update(s, inputs, ctx) { for (const [id, p] of Object.entries(s.players)) p.x += inputs[id].x * 300 * ctx.dt; },
    actions: {
      shoot(s, me, x, ctx) {
        const seen = lagCompensation ? ctx.seenBy(me) : s.players;
        ctx.emit('shot', Math.abs(seen.p2.x - x) < 10);
      },
    },
  };
  let n = 0;
  const room = new Room(def, { seed: 's', makeToken: () => `t${++n}` });
  const queue = [];
  let now = 0;
  const later = fn => queue.push({ at: now + 100, fn });
  const make = onEvent => {
    const c = { core: new ClientCore(def, { send: t => later(() => room.receive(c.slot, t)), onEvent }) };
    c.slot = room.connect(t => later(() => c.core.receive(t, now / 1000)));
    return c;
  };
  const shooter = make((e, hit) => { if (e === 'shot') { shots++; hits += hit; } }), target = make();
  let dir = 1;
  for (let i = 0; i < 900; i++) {
    now += 1000 / 30;
    while (queue.length && queue[0].at <= now) queue.shift().fn();
    if (i % 8 === 0) target.core.setInput({ x: (dir = i % 24 === 0 ? dir : -dir) });
    const screen = shooter.core.render(1, 1 / 30, now / 1000);
    if (i > 60 && i % 5 === 0 && screen?.players.p2) shooter.core.act('shoot', screen.players.p2.x);
    shooter.core.step(); target.core.step();
    room.tick();
  }
  // Two clients both hear each shot, but only the shooter counts.
  return { shots, rate: hits / shots };
}

test('a perfectly aimed shot hits, despite 200 ms delay', () => {
  const without = play(false), withIt = play(true);
  console.log(`accuracy without: ${(without.rate * 100).toFixed(0)}%, with: ${(withIt.rate * 100).toFixed(0)}%`);
  assert.ok(withIt.shots > 100);
  assert.ok(withIt.rate > 0.95, `only ${withIt.rate}`);
  assert.ok(without.rate < withIt.rate);
});

// On a real screen, drawing falls between two ticks, and a shot is aimed at
// exactly what was drawn.
test('shots are judged by the moment that was drawn, not the next tick', () => {
  const misses = [];
  const def = {
    lagCompensation: true, input: { x: { default: 0, min: -1, max: 1 } }, setup: () => ({ players: {} }),
    join(s, p) { s.players[p.id] = { x: 400 }; }, leave() {},
    update(s, inputs, ctx) { for (const [id, p] of Object.entries(s.players)) p.x += inputs[id].x * 300 * ctx.dt; },
    actions: { shoot(s, me, x, ctx) { ctx.emit('off', Math.abs(ctx.seenBy(me).p2.x - x)); } },
  };
  let n = 0, now = 0;
  const room = new Room(def, { seed: 's', makeToken: () => `t${++n}` }), queue = [];
  const later = fn => queue.push({ at: now + 100, fn });
  const make = onEvent => {
    const c = { core: new ClientCore(def, { send: t => later(() => room.receive(c.slot, t)), onEvent }) };
    c.slot = room.connect(t => later(() => c.core.receive(t, now / 1000)));
    return c;
  };
  const shooter = make((e, off) => { if (e === 'off') misses.push(off); }), target = make();
  for (let i = 0; i < 600; i++) {
    now += 1000 / 30;
    while (queue.length && queue[0].at <= now) queue.shift().fn();
    target.core.setInput({ x: i % 40 < 20 ? 1 : -1 });
    if (i > 60 && i % 5 === 0) {
      const alpha = (i % 7) / 7;
      shooter.core.act('shoot', shooter.core.render(alpha, 1 / 60, now / 1000).players.p2.x);
    }
    shooter.core.step(); target.core.step();
    room.tick();
  }
  assert.ok(misses.length > 90);
  // One tick of movement is 10 units.
  assert.ok(Math.max(...misses) < 1, `off by up to ${Math.max(...misses).toFixed(1)}`);
});

test('after a stutter, each shot is judged by its own moment', () => {
  const seen = [];
  const def = {
    lagCompensation: true, setup: () => ({ players: {} }), join(s, p) { s.players[p.id] = { x: 0 }; }, leave() {},
    update(s) { for (const p of Object.values(s.players)) p.x += 10; },
    actions: { shoot(s, me, _, ctx) { seen.push(ctx.seenBy(me).p2.x); } },
  };
  let n = 0;
  const room = new Room(def, { seed: 's', makeToken: () => `t${++n}` });
  const slot = room.connect(() => {});
  room.connect(() => {});
  for (let i = 0; i < 40; i++) room.tick();
  // Over a second of moves at once: the server takes most of them in one go.
  for (let i = 1; i <= 33; i++) room.receive(slot, JSON.stringify({ t: 'f', n: i, v: i, a: [30, 32, 33].includes(i) || i === 31 ? [['shoot', null]] : undefined }));
  room.tick();
  assert.deepEqual(seen, [300, 310]);
});
