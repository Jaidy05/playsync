// Builds the engine plugins for every platform from any computer.
//
//   ZIG=path/to/zig QUICKJS=folder GODOT_HEADER=folder node core/build.js [platform...]
//
// ZIG:          https://ziglang.org/download (tested with 0.17.1)
// QUICKJS:      quickjs-amalgam.zip, unpacked, from github.com/quickjs-ng/quickjs (tested with 0.18.0)
// GODOT_HEADER: where `godot --dump-gdextension-interface` wrote gdextension_interface.h
import { execFile } from 'node:child_process';
import { sourceHash, sources } from './sources.js';
import { existsSync, mkdirSync, readFileSync, rmSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const { ZIG, QUICKJS, GODOT_HEADER } = process.env;
const build = join(here, 'build'), bin = join(here, '../engines/godot/addons/playsync/bin');
mkdirSync(build, { recursive: true });
mkdirSync(bin, { recursive: true });

const files = sources();
// Byte lists, because some compilers limit how long a piece of text may be.
let h = '/* Made by build.js. */\n';
Object.values(files).forEach((text, i) => {
  h += `static const char js_${i}[] = {${[...Buffer.from(text), 0].map(b => (b > 127 ? b - 256 : b)).join(',')}};\n`;
});
h += `static const struct { const char *name, *text; } playsync_files[] = {\n${Object.keys(files).map((f, i) => `  { "playsync/${f}", js_${i} },`).join('\n')}\n};\n`;
writeFileSync(join(build, 'playsync_js.h'), h);

const all = {
  'windows.x86_64.dll': ['x86_64-windows-gnu'],
  'windows.arm64.dll': ['aarch64-windows-gnu'],
  'linux.x86_64.so': ['x86_64-linux-gnu.2.28', '-lm', '-lpthread'],
  'linux.arm64.so': ['aarch64-linux-gnu.2.28', '-lm', '-lpthread'],
  'macos.x86_64.dylib': ['x86_64-macos.11.0'],
  'macos.arm64.dylib': ['aarch64-macos.11.0'],
};
const only = process.argv.slice(2);
const list = join(bin, 'built-from.json');
const built = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : {};
const todo = Object.entries(all).filter(([name]) => !only.length || only.some(o => name.startsWith(o)));
async function worker() {
  for (let next; (next = todo.shift());) {
    const [name, [target, ...libs]] = next, out = join(bin, name);
    const args = ['cc', '-target', target, '-shared', '-fPIC', '-O2', '-s', '-std=gnu11', '-fvisibility=hidden', '-fno-sanitize=all', '-w', '-D_GNU_SOURCE', '-DNDEBUG',
      `-I${build}`, `-I${QUICKJS}`, `-I${GODOT_HEADER}`, `-I${here}`,
      join(here, 'godot.c'), join(here, 'playsync_core.c'), join(QUICKJS, 'quickjs-amalgam.c'), ...libs,
      // Mac libraries carry a name inside. Left alone, it is the full path on this computer.
      ...(name.endsWith('.dylib') ? [`-Wl,-install_name,@rpath/${name}`] : []), '-o', out];
    const failed = await new Promise(ok => execFile(ZIG, args, (e, _out, err) => ok(e && (err || e.message))));
    if (failed) { console.error(`${name} failed\n${failed}`); process.exitCode = 1; continue; }
    if (readFileSync(out, 'latin1').toLowerCase().includes(basename(homedir()).toLowerCase())) { console.error(`${name} has the path of your home folder in it. Do not share it.`); process.exitCode = 1; continue; }
    built[name] = sourceHash();
    console.log(`${name}  ${(statSync(out).size / 1e6).toFixed(2)} MB`);
  }
}
await Promise.all([worker(), worker(), worker()]);
writeFileSync(list, `${JSON.stringify(built, Object.keys(all), 2)}\n`);
for (const f of readdirSync(bin)) if (/\.(lib|pdb)$/.test(f)) rmSync(join(bin, f));
