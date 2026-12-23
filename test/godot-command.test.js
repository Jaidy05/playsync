import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from '../core/sources.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, 'godot', ...args], { cwd, encoding: 'utf8' });

test('playsync godot makes a project, and only adds to one that exists', t => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-cmd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(run(dir, 'fresh').status, 0);
  for (const f of ['project.godot', 'main.tscn', 'addons/playsync/playsync.gd', 'server/public/game.js', 'server/.gdignore', 'AGENTS.md', 'server/AGENTS.md']) assert.ok(existsSync(join(dir, 'fresh', f)), f);

  writeFileSync(join(dir, 'notes.txt'), 'hello');
  assert.equal(run(dir).status, 2, 'must not fill a folder that is not a Godot project');

  const mine = 'config_version=5\n';
  writeFileSync(join(dir, 'project.godot'), mine);
  writeFileSync(join(dir, 'main.gd'), '# mine');
  assert.equal(run(dir).status, 0);
  writeFileSync(join(dir, 'server/public/game.js'), '// my rules');
  assert.equal(run(dir).status, 0);
  assert.equal(readFileSync(join(dir, 'project.godot'), 'utf8'), mine);
  assert.equal(readFileSync(join(dir, 'main.gd'), 'utf8'), '# mine');
  assert.equal(readFileSync(join(dir, 'server/public/game.js'), 'utf8'), '// my rules');
  assert.ok(!existsSync(join(dir, 'main.tscn')));
});

test('the engine plugins were built from the current code', () => {
  const built = JSON.parse(readFileSync(new URL('../engines/godot/addons/playsync/bin/built-from.json', import.meta.url)));
  assert.equal(Object.keys(built).length, 6);
  for (const [name, hash] of Object.entries(built)) assert.equal(hash, sourceHash(), `${name} is out of date. Run core/build.js`);
});

test('the engine plugins do not contain a path from the computer that built them', () => {
  const bin = new URL('../engines/godot/addons/playsync/bin/', import.meta.url);
  for (const f of readdirSync(bin)) assert.doesNotMatch(readFileSync(new URL(f, bin), 'latin1'), /[A-Z]:\\Users\\|\/Users\/\w|\/home\/\w/i, f);
});

test('collects the rules and everything they import', async () => {
  const { collectRules } = await import('../src/rules.js');
  const dir = mkdtempSync(join(tmpdir(), 'playsync-rules-'));
  mkdirSync(join(dir, 'public/maps'), { recursive: true });
  writeFileSync(join(dir, 'public/game.js'), "import a, { b } from './maps/one.js';\nimport '../shared.js';\nexport default {};");
  writeFileSync(join(dir, 'public/maps/one.js'), "export * from './two.js'; export default 1;");
  writeFileSync(join(dir, 'public/maps/two.js'), "import g from '../game.js'; export const b = 2;");
  writeFileSync(join(dir, 'shared.js'), '');
  const { main, files } = await collectRules(join(dir, 'public/game.js'));
  rmSync(dir, { recursive: true });
  assert.equal(main, 'rules/game.js');
  assert.deepEqual(Object.keys(files).sort(), ['rules/game.js', 'rules/maps/one.js', 'rules/maps/two.js', 'shared.js']);
});
