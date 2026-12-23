// Proves that `playsync check` catches each bug it claims to, and leaves correct games alone.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { join } from 'node:path';

const dir = rel => fileURLToPath(new URL(rel, import.meta.url));
const games = rel => readdirSync(dir(rel)).filter(f => f.endsWith('.js')).sort();

// Error ids that a broken game may report besides its own, because the one
// mistake necessarily causes them too.
const EXTRAS = {
  // view() rewrites the real state, but the replay never calls view(), so the replayed game differs.
  'view-changes-state.js': ['outside-state'],
  // view() reverses the real log between snapshots, so screens really do end up different from the server.
  'view-changes-state--reverse.js': ['out-of-sync'],
  // An object stored in two places is reported as shared before the two references close into a loop.
  'bad-state--cycle.js': ['shared-object'],
};

const exec = promisify(execFile);
async function run(file, seed = 1) {
  const { stdout } = await exec(process.execPath, [dir('./run-check.js'), file, seed], { maxBuffer: 1e8 });
  return JSON.parse(stdout);
}
// How long an update took is measured, so it differs from run to run.
const unmeasured = r => {
  const findings = r.findings.filter(f => f.id !== 'slow-update');
  return { ...r, findings, warnings: r.warnings - (r.findings.length - findings.length) };
};
const sideBySide = { concurrency: Math.max(2, Math.floor(availableParallelism() / 2)) };

const show = r => r.findings.map(f => `\n  ${f.level} ${f.id}: ${f.title}`).join('') || ' (no findings)';
const errorIds = r => [...new Set(r.findings.filter(f => f.level === 'error').map(f => f.id))];

describe('broken games', sideBySide, () => {
for (const name of games('./broken/')) {
  const id = name.replace(/\.js$/, '').split('--')[0];
  test(`broken/${name} reports ${id}`, async () => {
    const file = join(dir('./broken/'), name);
    const [r, again] = await Promise.all([run(file), run(file)]);
    // Left out: not-shared games really are random, and how much of a slow game is tested depends on speed.
    if (!/^(not-shared|slow-update)/.test(name)) assert.deepEqual(unmeasured(again), unmeasured(r), 'the same seed gave a different report');
    const hits = r.findings.filter(f => f.id === id);
    assert.ok(hits.length, `missed ${id}. Got:${show(r)}`);
    if (hits.some(f => f.level === 'error')) assert.equal(r.ok, false);
    const unrelated = errorIds(r).filter(e => e !== id && !(EXTRAS[name] || []).includes(e));
    assert.deepEqual(unrelated, [], `unrelated errors:${show(r)}`);
  });
}
});

test('there is a broken game for every finding id in check.js', () => {
  const source = readFileSync(dir('../src/check.js'), 'utf8');
  const ids = new Set([...source.matchAll(/add\('(?:error|warning)', '([a-z-]+)'/g)].map(m => m[1]));
  for (const id of ['shared-object', 'bad-state']) ids.add(id); // chosen by a ternary
  ids.delete('playsync-bug');
  const covered = new Set(games('./broken/').map(f => f.replace(/\.js$/, '').split('--')[0]));
  assert.deepEqual([...ids].filter(id => !covered.has(id)), []);
});

describe('correct games', sideBySide, () => {
  const all = [dir('../template/public/game.js'), ...games('./good/').map(f => join(dir('./good/'), f)),
    ...['shooter', 'platformer', 'bluff-cards', 'wave-survival'].map(n => dir(`../examples/${n}/public/game.js`))];
  for (const file of all) {
    test(`${file.split(/[\\/]/).slice(-3).join('/')} has no errors, seeds 1 to 5`, async () => {
      const reports = await Promise.all([1, 2, 3, 4, 5, 3].map(seed => run(file, seed)));
      reports.forEach((r, i) => assert.ok(r.ok, `run ${i + 1}:${show(r)}`));
      assert.deepEqual(unmeasured(reports[5]), unmeasured(reports[2]), 'the same seed gave a different report');
      if (file.includes('template')) for (const r of reports) assert.deepEqual(r.findings, [], show(r));
    });
  }
});
