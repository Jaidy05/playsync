// Runs real Godot against a real server. Set GODOT to the Godot program to
// include these: GODOT=/path/to/godot npm test
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineSuite } from './engine-suite.js';

const { GODOT } = process.env;
const here = p => fileURLToPath(new URL(p, import.meta.url));

engineSuite('godot', !GODOT && 'set GODOT to run these', () => {
  const dir = mkdtempSync(join(tmpdir(), 'playsync-godot-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  cpSync(here('../engines/godot'), dir, { recursive: true });
  cpSync(here('./godot/player.gd'), join(dir, 'test_player.gd'));
  const r = spawnSync(GODOT, ['--headless', '--path', dir, '--import'], { encoding: 'utf8' });
  assert.doesNotMatch(r.stdout + r.stderr, /SCRIPT ERROR|Parse Error/);
  return options => spawn(GODOT, ['--headless', '--path', dir, '--script', 'res://test_player.gd', '--', ...Object.entries(options).map(([k, v]) => `--${k}=${v}`)]);
});
