import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { startServer } from '../src/server.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = cwd => spawnSync(process.execPath, [cli, 'unity'], { cwd, encoding: 'utf8' });

test('playsync unity adds a package, and leaves your files alone', t => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-unity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(run(dir).status, 2, 'must refuse a folder that is not a Unity project');
  for (const d of ['Assets', 'Packages']) mkdirSync(join(dir, d));
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  const pack = join(dir, 'Packages/com.playsync.client');
  for (const f of ['Assets/CoinDash.cs', 'Server/public/game.js', 'Server/AGENTS.md', 'AGENTS.md']) assert.ok(existsSync(join(dir, f)), f);

  // Unity ignores a package file without a .meta, and mixes up ones with the same id.
  const files = readdirSync(pack, { recursive: true }).map(f => f.replaceAll('\\', '/'));
  const ids = files.filter(f => !f.endsWith('.meta')).map(f => readFileSync(join(pack, `${f}.meta`), 'utf8').match(/guid: ([0-9a-f]{32})\n/)[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(files.length, ids.length * 2);
  const before = readFileSync(join(pack, 'Runtime/PlaysyncNet.cs.meta'), 'utf8');

  for (const f of ['Assets/CoinDash.cs', 'Server/public/game.js', 'AGENTS.md']) writeFileSync(join(dir, f), 'mine');
  assert.equal(run(dir).status, 0);
  for (const f of ['Assets/CoinDash.cs', 'Server/public/game.js', 'AGENTS.md']) assert.equal(readFileSync(join(dir, f), 'utf8'), 'mine');
  assert.equal(readFileSync(join(pack, 'Runtime/PlaysyncNet.cs.meta'), 'utf8'), before);
});

test('the plugin is not named like our own code, which Windows would mix up', () => {
  const read = f => readFileSync(new URL(`../engines/unity/com.playsync.client/Runtime/${f}`, import.meta.url), 'utf8');
  const plugin = read('Core.cs').match(/Plugin = "(\w+)"/)[1];
  assert.notEqual(plugin.toLowerCase(), JSON.parse(read('Playsync.asmdef')).name.toLowerCase());
  assert.match(readFileSync(new URL('../src/unity.js', import.meta.url), 'utf8'), new RegExp(`/${plugin}\\.dll`));
});

test('Unity and Godot run the rules in a browser with the same code', () => {
  const text = f => readFileSync(new URL(`../engines/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const godot = text('godot/addons/playsync/playsync.gd').match(/const WEB_CORE := """\n([\s\S]*?)"""/)[1].replaceAll('\\\\', '\\');
  const cs = [...text('unity/com.playsync.client/Runtime/Browser.cs').matchAll(/= @"\n((?:[^"]|"")*)"/g)].map(m => m[1].replaceAll('""', '"'));
  assert.equal(cs[0], godot);
  for (const code of cs) new Function(code); // valid JavaScript
});

test('compressed exports are served so that browsers unpack them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-gz-'));
  writeFileSync(join(dir, 'game.js'), 'export default { setup: () => ({}), join() {}, leave() {}, actions: { a() {} } };');
  writeFileSync(join(dir, 'a.wasm.gz'), gzipSync('hello'));
  writeFileSync(join(dir, 'a.data.br'), brotliCompressSync('hello'));
  const s = await startServer({ gameFile: join(dir, 'game.js'), port: 0, log: () => {} });
  t.after(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const [f, type] of [['a.wasm.gz', 'application/wasm'], ['a.data.br', 'application/octet-stream']]) {
    const r = await fetch(`http://127.0.0.1:${s.port}/${f}`);
    assert.equal(r.headers.get('content-type'), type);
    assert.equal(await r.text(), 'hello');
  }
});

test('playsync dev names the web export when there is one', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-play-'));
  mkdirSync(join(dir, 'play'));
  writeFileSync(join(dir, 'play/index.html'), 'game');
  writeFileSync(join(dir, 'game.js'), 'export default { setup: () => ({}), join() {}, leave() {}, actions: { a() {} } };');
  const child = spawn(process.execPath, [cli, 'dev', join(dir, 'game.js'), '--child', '--port', '0']);
  t.after(async () => { child.kill(); await new Promise(r => child.on('close', r)); rmSync(dir, { recursive: true, force: true }); });
  let said = '';
  child.stdout.on('data', d => { said += d; });
  for (let i = 0; i < 100 && !said.includes('/playtest'); i++) await new Promise(r => setTimeout(r, 50));
  const link = said.match(/Web export:\s+(\S+)/)[1];
  assert.equal(await (await fetch(link)).text(), 'game');
  const short = await fetch(link.replace(/\/$/, '?room=ABC'));
  assert.equal(short.url, `${link}?room=ABC`);
  assert.equal(await short.text(), 'game');
});
