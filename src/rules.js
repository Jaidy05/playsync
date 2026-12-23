// Collects the rules file and the files it imports, for game engines that run
// them to make controls feel instant. Browsers download the same files.
import { readFile } from 'node:fs/promises';
import { basename, dirname, posix, resolve } from 'node:path';

const IMPORT = /\b(?:import|export)\s*(?:[\w*{}\s,$]*?\bfrom\s*)?["'](\.{1,2}\/[^"']+)["']/g;

const HERE = new URL('.', import.meta.url);

/** playsync's own code, for web exports: a browser can run it as it is. */
export async function collectCore() {
  const names = ['glue.js', 'client-core.js', 'game.js', 'room.js', 'util.js'];
  return Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(new URL(n, HERE), 'utf8')])));
}

export async function collectRules(gameFile) {
  const files = {}, root = dirname(resolve(gameFile));
  const add = async name => {
    if (Object.hasOwn(files, name)) return;
    files[name] = '';
    files[name] = await readFile(resolve(root, posix.relative('rules', name)), 'utf8');
    for (const [, to] of files[name].matchAll(IMPORT)) await add(posix.normalize(posix.join(posix.dirname(name), to)));
  };
  const main = `rules/${basename(gameFile)}`;
  await add(main);
  return { main, files };
}
