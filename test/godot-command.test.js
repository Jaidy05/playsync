import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
