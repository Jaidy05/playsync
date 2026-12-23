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
    const { bot, seen } = watch(await loadGame(coins), { server: `http://localhost:${s.port}`, room: 'GODOT', name: 'Node' });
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
    const drawn = g.all('drawn').slice(100), fast = drawn.filter(([, d, dt]) => dt > 0.004 && Math.abs(d) / dt > 260 * 1.5);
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
    // A cable to cut.
    const wires = new Set();
    const cable = createServer(a => {
      const b = connect(s.port, '127.0.0.1');
      for (const w of [a, b]) { wires.add(w); w.on('error', () => {}); w.on('close', () => { a.destroy(); b.destroy(); wires.delete(w); }); }
      a.pipe(b); b.pipe(a);
    });
    await new Promise(ok => cable.listen(0, '127.0.0.1', ok));
    t.after(() => cable.close());
    const g = player({ link: `http://127.0.0.1:${cable.address().port}`, room: 'DROP', play: 'coins', seconds: 7 });
    while (g.all('state').length < 40) await new Promise(r => setTimeout(r, 50));
    for (const w of wires) w.destroy();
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

  test('controls answer promptly, also after a quiet spell', async t => {
    const s = await startServer({ gameFile: coins, port: 0, log: () => {} });
    t.after(() => s.close());
    const g = player({ link: `http://127.0.0.1:${s.port}`, play: 'taps', seconds: 7 });
    await g.done;
    assert.equal(g.errors, '');
    const delays = g.all('delay').sort((a, b) => a - b);
    assert.ok(delays.length >= 6);
    assert.ok(delays[delays.length >> 1] < 190, `took ${delays} ms`);
  });

  process.on('exit', () => dir && rmSync(dir, { recursive: true, force: true }));
});
