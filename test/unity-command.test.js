import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
