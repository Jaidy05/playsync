import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTunnel } from '../src/share.js';
import { startServer } from '../src/server.js';
import { fileURLToPath } from 'node:url';

// Stands in for cloudflared, so the tests never touch the internet.
const fake = code => ({ command: process.execPath, args: ['-e', code, '--'] });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('finds the link, waits until it works, and closes the program', async () => {
  let asked = 0;
  const t = await openTunnel(1234, {
    ...fake('console.error("pid=" + process.pid + " https://some-test-words.trycloudflare.com"); setInterval(() => {}, 1000)'),
    reachable: async url => { asked++; return url === 'https://some-test-words.trycloudflare.com'; },
  });
  assert.equal(asked, 1);
  assert.equal(t.url, 'https://some-test-words.trycloudflare.com');
  assert.ok(alive(t.pid));
  t.close();
  await new Promise(r => setTimeout(r, 300));
  assert.ok(!alive(t.pid));
});

test('says why when no link can be opened', async () => {
  await assert.rejects(openTunnel(1234, fake('console.error("2026 ERR too many tunnels"); process.exit(1)')), /too many tunnels/);
  await assert.rejects(openTunnel(1234, { command: 'no-such-program-here' }), /Could not open/);
});

test('invites use the public link while sharing, and reveal nothing otherwise', async t => {
  const s = await startServer({ gameFile: fileURLToPath(new URL('../template/public/game.js', import.meta.url)), port: 0, host: '127.0.0.1' });
  t.after(() => s.close());
  const ask = () => fetch(`http://127.0.0.1:${s.port}/playsync/local`);
  assert.deepEqual(await (await ask()).json(), {});
  s.publicUrl = 'https://x.trycloudflare.com';
  assert.deepEqual(await (await ask()).json(), { url: 'https://x.trycloudflare.com' });
});
