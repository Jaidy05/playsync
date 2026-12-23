import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.js';
import { loadGame } from '../src/load.js';
import { joinRoom } from '../src/join.js';
import { controlRoom } from '../src/control.js';

const until = async fn => { const end = Date.now() + 5000; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); } };

test('computer players and hand-driven agents share one real room', async t => {
  const file = fileURLToPath(new URL('../template/public/game.js', import.meta.url));
  const def = await loadGame(file);
  const s = await startServer({ gameFile: file, port: 0, log: () => {} });
  const at = { server: `http://localhost:${s.port}`, room: 'JOIN' };
  const bot = joinRoom(def, { ...at, name: 'Bot' });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const agent = controlRoom(def, { ...at, name: 'Agent', port, log: () => {} });
  t.after(() => { bot.stop(); agent.stop(); return s.close(); });
  await until(() => bot.core.ready && agent.core.ready && Object.keys(bot.core.state.players).length === 2);
  const url = `http://127.0.0.1:${port}/`;
  const a = await (await fetch(url)).json();
  const dir = a.state.players[a.me].x > 400 ? -1 : 1;
  const b = await (await fetch(url, { method: 'POST', body: JSON.stringify({ input: { x: dir, y: 0 }, for: 0.4 }) })).json();
  const moved = (b.state.players[a.me].x - a.state.players[a.me].x) * dir;
  assert.ok(moved > 60 && moved < 180, `moved ${moved}`);
  await until(() => Math.abs(bot.core.state.players[a.me].x - agent.core.state.players[a.me].x) < 0.01);
  // An earlier hold running out must not cancel a newer one.
  const start = agent.core.state.players[a.me], down = start.y > 250 ? -1 : 1, y0 = start.y;
  const post = m => fetch(url, { method: 'POST', body: JSON.stringify(m) });
  const first = post({ input: { x: 0, y: 0 }, for: 0.2 });
  await new Promise(r => setTimeout(r, 80));
  await Promise.all([first, post({ input: { x: 0, y: down }, for: 0.6 })]);
  const went = (agent.core.state.players[a.me].y - y0) * down;
  assert.ok(went > 110, `only moved ${went}`);

  assert.equal((await fetch(url, { method: 'POST', body: '{"actions":[["nope"]]}' })).status, 400);
  assert.equal((await fetch(url, { headers: { origin: 'http://evil.test' } })).status, 403);
});

test('over a real connection nobody moves faster than the rules allow', async t => {
  const file = fileURLToPath(new URL('../template/public/game.js', import.meta.url));
  const def = await loadGame(file);
  const s = await startServer({ gameFile: file, port: 0, log: () => {} });
  const at = { server: `http://localhost:${s.port}`, room: 'SPEED' };
  const bots = ['A', 'B', 'C'].map(name => joinRoom(def, { ...at, name }));
  t.after(() => { bots.forEach(b => b.stop()); return s.close(); });
  await until(() => bots.every(b => b.core.ready && b.core.players.length === 3));
  const { core } = bots[0];
  let last = null, fastest = 0, pairs = 0;
  const began = performance.now(), firstTick = core.baseTick;
  const receive = core.receive.bind(core);
  core.receive = (text, now) => {
    receive(text, now);
    const cur = { tick: core.baseTick, players: structuredClone(core.base.s.players) };
    if (last && cur.tick > last.tick) for (const id of Object.keys(cur.players)) {
      if (!last.players[id]) continue;
      const d = Math.hypot(cur.players[id].x - last.players[id].x, cur.players[id].y - last.players[id].y);
      fastest = Math.max(fastest, d / (cur.tick - last.tick) * 30); pairs++;
    }
    last = cur;
  };
  await new Promise(r => setTimeout(r, 4000));
  const rate = (core.baseTick - firstTick) / ((performance.now() - began) / 1000);
  assert.ok(pairs > 200);
  assert.ok(fastest <= 260.1, `fastest ${fastest}`);
  assert.ok(rate > 28 && rate < 32, `${rate} updates a second`);
});
