// Runs the Unity connector's networking code (everything but the component
// that touches the scene) with .NET. Set DOTNET=dotnet to include these.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineSuite } from './engine-suite.js';

const { DOTNET } = process.env;
const here = p => fileURLToPath(new URL(p, import.meta.url));
const [os, ext, prefix] = { win32: ['windows', 'dll', ''], darwin: ['macos', 'dylib', 'lib'], linux: ['linux', 'so', 'lib'] }[process.platform];
const cpu = process.arch === 'arm64' ? 'arm64' : 'x86_64';

engineSuite('unity', !DOTNET && 'set DOTNET to run these', () => {
  const out = here('./unity/out');
  const r = spawnSync(DOTNET, ['build', here('./unity/Player.csproj'), '-c', 'Release', '-o', out, '-v', 'q', '--nologo'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  copyFileSync(here(`../engines/godot/addons/playsync/bin/${os}.${cpu}.${ext}`), join(out, `${prefix}playsync_core.${ext}`));
  return options => spawn(DOTNET, [join(out, 'Player.dll'), ...Object.entries(options).map(([k, v]) => `--${k}=${v}`)]);
});
