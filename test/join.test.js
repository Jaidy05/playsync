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
  t.after(() => { bot.stop(); agent.stop(); setTimeout(() => process.exit(), 200).unref(); return s.close(); });
  await until(() => bot.core.ready && agent.core.ready && Object.keys(bot.core.state.players).length === 2);
  const url = `http://127.0.0.1:${port}/`;
  const a = await (await fetch(url)).json();
  const dir = a.state.players[a.me].x > 400 ? -1 : 1;
  const b = await (await fetch(url, { method: 'POST', body: JSON.stringify({ input: { x: dir, y: 0 }, for: 0.4 }) })).json();
  const moved = (b.state.players[a.me].x - a.state.players[a.me].x) * dir;
  assert.ok(moved > 60 && moved < 180, `moved ${moved}`);
  await until(() => Math.abs(bot.core.state.players[a.me].x - agent.core.state.players[a.me].x) < 0.01);
  assert.equal((await fetch(url, { method: 'POST', body: '{"actions":[["nope"]]}' })).status, 400);
  assert.equal((await fetch(url, { headers: { origin: 'http://evil.test' } })).status, 403);
});
