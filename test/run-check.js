// Runs one check in its own process, so tests can run side by side.
import { loadGame } from '../src/load.js';
import { check } from '../src/check.js';
const [file, seed] = process.argv.slice(2);
const r = check(await loadGame(file), { seed: Number(seed), gameFile: file });
for (const s of r.scenarios) delete s.tickMs; // the only measured value
process.stdout.write(JSON.stringify(r));
