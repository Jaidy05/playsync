// Exports the Godot project for the web and plays it in Chrome. Needs GODOT
// with its web export templates installed, and CHROME: see .github/workflows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from '../src/server.js';

const { GODOT, CHROME } = process.env;
const here = p => fileURLToPath(new URL(p, import.meta.url));

test('a Godot web export joins from its own link, with instant controls', { skip: !(GODOT && CHROME) && 'set GODOT and CHROME to run this' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-web-'));
  cpSync(here('../engines/godot'), dir, { recursive: true });
  cpSync(here('./godot/web_player.gd'), join(dir, 'web_player.gd'));
  writeFileSync(join(dir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://web_player.gd" id="1"]\n\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n');
  mkdirSync(join(dir, 'server/public/play'), { recursive: true });
  cpSync(here('../template/public'), join(dir, 'server/public'), { recursive: true });
  spawnSync(GODOT, ['--headless', '--path', dir, '--import']);
  const made = spawnSync(GODOT, ['--headless', '--path', dir, '--export-release', 'Web'], { encoding: 'utf8' });
  t.diagnostic(`export: ${(made.stdout + made.stderr).split('\n').filter(l => /error|warn/i.test(l)).join(' | ') || 'no complaints'}`);
  assert.ok(existsSync(join(dir, 'server/public/play/index.html')), made.stdout + made.stderr);

  const s = await startServer({ gameFile: join(dir, 'server/public/game.js'), port: 0, log: () => {} });
  const wire = createServer(a => {
    const b = connect(s.port, '127.0.0.1');
    for (const w of [a, b]) { w.setNoDelay(true); w.on('error', () => {}); w.on('close', () => { a.destroy(); b.destroy(); }); }
    for (const [from, to] of [[a, b], [b, a]]) from.on('data', d => setTimeout(() => { if (!to.destroyed) to.write(d); }, 100));
  });
  await new Promise(ok => wire.listen(0, '127.0.0.1', ok));
  const profile = mkdtempSync(join(tmpdir(), 'playsync-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', 'about:blank']);
  t.after(async () => {
    chrome.kill();
    wire.close();
    await s.close();
    await new Promise(r => setTimeout(r, 500));
    for (const d of [dir, profile]) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  });
  const port = await new Promise((ok, no) => { let e = ''; chrome.stderr.on('data', d => { e += d; const m = e.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]); }); chrome.on('exit', () => no(new Error(e))); });

  async function play(query) {
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl), said = [];
    await new Promise(ok => ws.on('open', ok));
    ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.method === 'Runtime.consoleAPICalled') said.push(m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Runtime.exceptionThrown') said.push(`EXCEPTION ${m.params.exceptionDetails.exception?.description}`);
    });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable' }));
    ws.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: { url: `http://127.0.0.1:${wire.address().port}/play/index.html?${query}` } }));
    for (let i = 0; i < 600 && !said.some(l => l.includes('@done')); i++) await new Promise(r => setTimeout(r, 100));
    ws.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`);
    const done = said.find(l => l.includes('@done'));
    assert.ok(done, `never finished:\n${said.join('\n')}`);
    assert.ok(!said.some(l => /EXCEPTION|SCRIPT ERROR|instant controls are off/.test(l)), said.join('\n'));
    return { ...JSON.parse(done.slice(done.indexOf('{'))), joined: said.find(l => l.includes('@joined')) };
  }
  const fast = await play('room=WEB1'), slow = await play('room=WEB2&instant=0');
  t.diagnostic(`press to movement: ${fast.delay} ms instant, ${slow.delay} ms without (${fast.fps} and ${slow.fps} frames a second)`);
  assert.match(fast.joined, /p1 WEB1 http:\/\/127\.0\.0\.1:\d+\/play\/\?room=WEB1/);
  assert.equal(fast.instant, true);
  assert.equal(slow.instant, false);
  assert.ok(fast.delay < 150, `took ${fast.delay} ms`);
  assert.ok(slow.delay > 250);
});
