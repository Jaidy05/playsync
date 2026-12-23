// The JavaScript that is built into the engine plugins.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

export const sources = () => ({
  'glue.js': read('./glue.js'),
  ...Object.fromEntries(['client-core.js', 'game.js', 'room.js', 'util.js'].map(f => [f, read(`../src/${f}`)])),
});
export const sourceHash = () => createHash('sha256').update(JSON.stringify([sources(), read('./playsync_core.c'), read('./godot.c')])).digest('hex').slice(0, 16);
