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
