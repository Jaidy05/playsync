import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTunnel, untilReachable } from '../src/share.js';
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

test('waits for a slow link, says so once, and does not look it up before it exists', async () => {
  let asked = 0, tried = 0, told = 0;
  const options = { listed: async () => ++asked > 5, works: async () => ++tried > 1, slow: 20, pause: 10 };
  assert.equal(await untilReachable('https://a.trycloudflare.com', () => false, () => told++, options), true);
  assert.deepEqual([asked, tried, told], [6, 2, 1]);
  // Gives up in the end, when the program stops, and still tries where name servers are blocked.
  const never = { listed: async () => false, works: async () => assert.fail('looked too early'), slow: 10, pause: 5, patience: 60 };
  assert.equal(await untilReachable('https://a.trycloudflare.com', () => false, () => {}, never), false);
  assert.equal(await untilReachable('https://a.trycloudflare.com', () => true, () => {}, never), false);
  assert.equal(await untilReachable('https://a.trycloudflare.com', () => false, () => {}, { listed: async () => null, works: async () => true, slow: 20, pause: 5 }), true);
});

test('gets a new link when Cloudflare drops one, and notices when a working one is dropped', async () => {
  const urls = [];
  let lost = 0;
  // The first link is dropped before it works. The next works, then is dropped a moment later.
  const t = await openTunnel(1234, {
    ...fake('const id = "n" + process.pid; console.error("https://" + id + ".trycloudflare.com"); setTimeout(() => console.error("ERR Unauthorized: Tunnel not found"), 700); setInterval(() => {}, 1000)'),
    pause: 10, onLost: () => lost++,
    reachable: async (url, isOver) => { urls.push(url); if (urls.length > 1) return true; while (!isOver()) await new Promise(r => setTimeout(r, 10)); return false; },
  });
  assert.equal(urls.length, 2);
  assert.notEqual(urls[0], urls[1]);
  assert.equal(t.url, urls[1]);
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(lost, 1);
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
