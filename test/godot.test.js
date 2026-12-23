// Runs real Godot against a real server. Set GODOT to the Godot program to
// include these: GODOT=/path/to/godot npm test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.js';
import { loadGame } from '../src/load.js';
import { joinRoom } from '../src/join.js';
import { clone, firstDifference } from '../src/util.js';

const GODOT = process.env.GODOT;
const here = p => fileURLToPath(new URL(p, import.meta.url));
const coins = here('../template/public/game.js');

describe('godot', { skip: !GODOT && 'set GODOT to run these', concurrency: 3 }, () => {
  let dir;
  test('setup', () => {
    dir = mkdtempSync(join(tmpdir(), 'playsync-godot-'));
    cpSync(here('../engines/godot'), dir, { recursive: true });
    cpSync(here('./godot/player.gd'), join(dir, 'test_player.gd'));
    const r = spawnSync(GODOT, ['--headless', '--path', dir, '--import'], { encoding: 'utf8' });
    assert.doesNotMatch(r.stdout + r.stderr, /SCRIPT ERROR|Parse Error/);
  });

  function player(options) {
    const p = { said: [], errors: '' };
    p.child = spawn(GODOT, ['--headless', '--path', dir, '--script', 'res://test_player.gd', '--', ...Object.entries(options).map(([k, v]) => `--${k}=${v}`)]);
    let rest = '';
    p.child.stdout.on('data', d => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) if (l.startsWith('@')) p.said.push(JSON.parse(l.slice(1)));
    });
    p.child.stdout.setEncoding('utf8');
    p.child.stderr.on('data', d => { p.errors += d; });
    p.done = new Promise(ok => p.child.on('close', ok));
    p.all = kind => p.said.filter(m => m.kind === kind).map(m => m.data);
    return p;
  }

  // Remembers what a normal playsync player was told, to compare with Godot.
  function watch(def, at) {
    const seen = new Map(), bot = joinRoom(def, at), receive = bot.core.receive.bind(bot.core);
    bot.core.receive = (t, n) => { receive(t, n); if (bot.core.base) seen.set(bot.core.baseTick, clone(bot.core.base.s)); };
    return { bot, seen };
  }
  // A long cable: everything takes `ms` longer each way. cut() breaks it.
  async function cable(t, port, ms = 0) {
    const wires = new Set();
    const wire = createServer(a => {
      const b = connect(port, '127.0.0.1');
      for (const w of [a, b]) { wires.add(w); w.setNoDelay(true); w.on('error', () => {}); w.on('close', () => { a.destroy(); b.destroy(); wires.delete(w); }); }
      for (const [from, to] of [[a, b], [b, a]]) from.on('data', d => { if (ms) setTimeout(() => { if (!to.destroyed) to.write(d); }, ms); else to.write(d); });
    });
    await new Promise(ok => wire.listen(0, '127.0.0.1', ok));
    t.after(() => { wire.close(); for (const w of wires) w.destroy(); });
    return { port: wire.address().port, cut: () => { for (const w of wires) w.destroy(); } };
  }
  // Moved more than 3 units further than top speed allows in that frame.
  const jumped = ([, d, dt]) => Math.abs(d) > 260 * dt * 1.2 + 3;
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];

  function compare(godot, seen) {
    let same = 0;
    // The first is sent the instant you join, before anyone else hears of it.
    for (const { tick, state } of godot.all('state').slice(1)) {
      if (!seen.has(tick)) continue;
      const d = firstDifference(state, seen.get(tick));
      assert.equal(d, null, `update ${tick}: ${JSON.stringify(d)}`);
      same++;
    }
    return same;
  }

  test('plays the coin game with others, smoothly, and leaves', async t => {
    const s = await startServer({ gameFile: coins, port: 0, log: () => {}, dev: true });
    t.after(() => s.close());
    const { bot, seen } = watch(await loadGame(coins), { server: `http://localhost:${s.port}`, room: 'GODOT', name: 'Node', brain: () => ({}) });
    t.after(() => bot.stop());
    const g = player({ link: `http://localhost:${s.port}/?room=godot`, name: 'Gôdot', play: 'coins', seconds: 8 });
    await g.done;
    assert.equal(g.errors, '');
    const [hello] = g.all('joined');
    assert.equal(hello.room, 'GODOT');
    assert.ok(compare(g, seen) > 150);
    const last = g.all('state').at(-1).state.players;
    assert.equal(last[hello.me].name, 'Gôdot');
    assert.ok(last[hello.me].score > 0, 'never got a coin');
    assert.ok(g.all('event').some(([n, d]) => n === 'coin' && d.by === hello.me));
    // Nothing may be drawn moving faster than the rules allow, except briefly to catch up.
    const drawn = g.all('drawn').slice(100), fast = drawn.filter(jumped);
    assert.ok(drawn.length > 300);
    assert.ok(fast.length < drawn.length * 0.01, `${fast.length} jumps in ${drawn.length}`);
    assert.match(g.all('url')[0], /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/\?room=GODOT$/);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(s.rooms.get('GODOT').slots.size, 1, 'leaving did not free the seat');
  });

  test('copies every kind of update exactly, and actions arrive once and in order', async t => {
    const file = here('./godot/odd-game.js');
    const s = await startServer({ gameFile: file, port: 0, log: () => {} });
    t.after(() => s.close());
    const { bot, seen } = watch(await loadGame(file), { server: `http://localhost:${s.port}`, room: 'ODD', brain: () => ({}) });
    t.after(() => bot.stop());
    const g = player({ link: `localhost:${s.port}`, room: 'ODD', play: 'odd', seconds: 6 });
    await g.done;
    assert.equal(g.errors, '');
    assert.ok(compare(g, seen) > 70);
    const end = g.all('state').at(-1).state;
    assert.deepEqual(end.got, Array.from({ length: 20 }, (_, i) => i));
    assert.deepEqual(end.placed, { x: 1.5, y: 2 });
    assert.deepEqual(g.all('rejected'), [['refuse', 'no "thanks"']]);
    assert.deepEqual(g.all('event'), [['placed', { x: 1.5, y: 2 }], ['private', 7]]);
  });

  test('comes back to the same seat after losing the connection, and explains refusals', async t => {
    const s = await startServer({ gameFile: coins, port: 0, log: () => {} });
    t.after(() => s.close());
    const line = await cable(t, s.port);
    const g = player({ link: `http://127.0.0.1:${line.port}`, room: 'DROP', play: 'coins', seconds: 7 });
    while (g.all('state').length < 40) await new Promise(r => setTimeout(r, 50));
    line.cut();
    await g.done;
    assert.equal(g.errors, '');
    assert.equal(g.all('disconnected').length, 1);
    assert.equal(g.all('reconnected').length, 1);
    assert.deepEqual(Object.keys(g.all('state').at(-1).state.players), [g.all('joined')[0].me]);
    const bad = player({ link: `http://127.0.0.1:${s.port}`, room: 'not a code!', seconds: 2 });
    await bad.done;
    assert.deepEqual(bad.all('failed'), ['That room code is not valid.']);
    assert.equal(bad.errors, '');
  });

  test('controls answer at once with 200 ms of delay, and within reason without the plugin', async t => {
    const s = await startServer({ gameFile: coins, port: 0, log: () => {} });
    t.after(() => s.close());
    const line = await cable(t, s.port, 100);
    const at = { play: 'taps', seconds: 7 };
    const [instant, waiting, near] = [player({ link: `http://127.0.0.1:${line.port}`, ...at }),
      player({ link: `http://127.0.0.1:${line.port}`, ...at, instant: 0 }), player({ link: `http://127.0.0.1:${s.port}`, ...at, instant: 0 })];
    await Promise.all([instant.done, waiting.done, near.done]);
    const ms = [instant, waiting, near].map(g => { assert.equal(g.errors, ''); assert.ok(g.all('delay').length >= 6); return middle(g.all('delay')); });
    t.diagnostic(`press to movement: ${ms[0]} ms instant, ${ms[1]} ms without, ${ms[2]} ms without on a fast connection`);
    assert.deepEqual([instant, waiting].map(g => g.all('end')[0]), [true, false]);
    assert.ok(ms[0] < 70, `instant took ${ms[0]} ms`);
    assert.ok(ms[2] < 190, `without took ${ms[2]} ms`);
  });

  for (const stutter of [0, 1]) test(`moving with 200 ms of delay is smooth${stutter ? ', also on a stuttering device' : ''}`, async t => {
    const s = await startServer({ gameFile: coins, port: 0, log: () => {} });
    t.after(() => s.close());
    const line = await cable(t, s.port, 100);
    const other = joinRoom(await loadGame(coins), { server: `http://localhost:${s.port}`, room: 'FAR', name: 'Node' });
    t.after(() => other.stop());
    const g = player({ link: `http://127.0.0.1:${line.port}`, room: 'FAR', play: 'circle', seconds: 8, stutter });
    await g.done;
    assert.equal(g.errors, '');
    const { me } = g.all('joined')[0];
    const moves = g.all('drawn').filter(([id]) => id === me).slice(60);
    const jumps = moves.filter(jumped), wrong = moves.filter(([, d, , dt]) => jumped([0, d, dt]));
    t.diagnostic(`${jumps.length} jumps in ${moves.length} frames (${wrong.length} if compared with the wrong frame)`);
    const worst = moves.map(([, d, was, dt], i) => ({ i, moved: +d.toFixed(1), allowed: +(260 * was).toFixed(1), thisFrame: +(260 * dt).toFixed(1) })).sort((p, q) => (Math.abs(q.moved) - q.allowed) - (Math.abs(p.moved) - p.allowed)).slice(0, 5);
    t.diagnostic(`worst: ${JSON.stringify(worst)}`);
    assert.ok(moves.length > 150);
    assert.ok(jumps.length <= moves.length * 0.01, `${jumps.length} jumps in ${moves.length} frames`);
  });

  test('shots hit what was on screen, with 200 ms of delay', async t => {
    const file = here('./godot/duel.js');
    const s = await startServer({ gameFile: file, port: 0, log: () => {} });
    t.after(() => s.close());
    const line = await cable(t, s.port, 100);
    const rates = await Promise.all([1, 0].map(async instant => {
      const room = `DUEL${instant}`;
      let turn = 0, x = 1;
      const target = joinRoom(await loadGame(file), { server: `http://localhost:${s.port}`, room, name: 'Dodger', brain: () => { if (++turn % 8 === 0) x = turn % 24 ? -x : x; return { input: { x } }; } });
      t.after(() => target.stop());
      const g = player({ link: `http://127.0.0.1:${line.port}`, room, play: 'duel', seconds: 9, instant });
      await g.done;
      assert.equal(g.errors, '');
      const shots = g.all('event').filter(([n]) => n === 'shot');
      assert.ok(shots.length > 25);
      return shots.filter(([, hit]) => hit).length / shots.length;
    }));
    t.diagnostic(`shots that hit: ${rates.map(r => `${Math.round(r * 100)}%`).join(' instant, ')} without the plugin`);
    for (const r of rates) assert.ok(r > 0.9, `only ${r}`);
  });

  test('rules that fail on the device fall back instead of breaking the game', async t => {
    const file = here('./godot/breaks-on-device.js');
    const s = await startServer({ gameFile: file, port: 0, log: () => {} });
    t.after(() => s.close());
    const g = player({ link: `http://127.0.0.1:${s.port}`, room: 'HANG', play: 'walk', seconds: 5 });
    await g.done;
    assert.match(g.errors, /instant controls are off/);
    assert.doesNotMatch(g.errors, /SCRIPT ERROR/);
    assert.equal(g.all('end')[0], false);
    const me = g.all('joined')[0].me;
    assert.ok(g.all('state').at(-1).state.players[me].x > 50, 'controls stopped working');
  });

  process.on('exit', () => dir && rmSync(dir, { recursive: true, force: true }));
});
