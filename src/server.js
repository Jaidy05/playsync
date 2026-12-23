// HTTP + WebSocket server: serves the game's files and hosts its rooms.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';
import { prepareGame } from './game.js';
import { loadGame } from './load.js';
import { collectCore, collectRules } from './rules.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BROWSER_FILES = new Set(['client.js', 'client-core.js', 'game.js', 'room.js', 'util.js', 'bot.js']);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const token = () => randomBytes(18).toString('base64url');
// Some engines drop unread messages once the socket closes, so the reason goes
// in the close itself too. It may hold 123 bytes.
const REFUSED = 4000;
function closeWith(ws, why) {
  let text = String(why);
  while (Buffer.byteLength(text) > 123) text = text.slice(0, -1);
  ws.close(REFUSED, text.toWellFormed());
}
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const roomCode = () => Array.from(randomBytes(5), b => LETTERS[b % LETTERS.length]).join('');

/** This computer's address on the local network, or null. */
export function localAddress() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) => list.map(a => ({ ...a, name })))
    .filter(a => a.family === 'IPv4' && !a.internal && !/virtual|vethernet|wsl|docker|vmware|loopback/i.test(a.name));
  const home = all.find(a => a.address.startsWith('192.168.')) || all.find(a => a.address.startsWith('10.')) || all[0];
  return home ? home.address : null;
}

export async function startServer({ gameFile, root, port = 3000, host, dev = false, maxRooms = 1000, log = console.log }) {
  const file = resolve(gameFile);
  const staticRoot = resolve(root || dirname(file));
  const def = await loadGame(file);
  const game = prepareGame(def);
  const build = dev ? token() : null;
  // Game engines run the rules too, to make controls feel instant.
  const rules = game.predict ? await collectRules(file).catch(() => null) : null;
  const core = rules ? await collectCore() : null;
  const self = { publicUrl: null }; // set by `playsync share`
  const rooms = new Map();
  const seen = new Map();

  // "localhost" means something else on a friend's device, so invite links need this.
  const shareAddress = () => {
    if (self.publicUrl) return self.publicUrl;
    const address = dev && localAddress();
    return address ? `http://${address}:${http.address().port}` : null;
  };

  function reportError(where, err) {
    // One noisy bug can fire 30 times a second, so count repeats instead.
    const key = `${where}:${err.message}`;
    const n = (seen.get(key) || 0) + 1;
    if (seen.size < 1000) seen.set(key, n);
    if (n === 1 || n % 1000 === 0) log(`[game error] ${where}(): ${err.stack || err}${n > 1 ? ` (x${n})` : ''}`);
  }

  function getRoom(code, quick) {
    let room = rooms.get(code);
    if (!room) {
      if (rooms.size >= maxRooms) return null;
      room = new Room(def, { code, seed: token(), makeToken: token, build, rules, core, share: shareAddress, hooks: { error: reportError } });
      Object.assign(room, { quick, due: performance.now(), emptySince: Date.now() });
      rooms.set(code, room);
    }
    return room;
  }

  function joinRoom(send, hello, close) {
    const quick = hello.room === 'quick';
    const code = quick ? null : String(hello.room ?? '').toUpperCase();
    if (!quick && !/^[A-Z0-9_-]{1,32}$/.test(code)) return { error: 'bad-room', message: 'That room code is not valid.' };
    const opts = { token: typeof hello.token === 'string' ? hello.token : undefined, name: hello.name, close, info: hello.info === true, wantsRules: hello.rules === true || hello.rules === 'web' ? hello.rules : false };
    if (quick) {
      for (const room of rooms.values()) {
        if (!room.quick || room.isFull) continue;
        const slot = room.connect(send, opts);
        if (!slot.error) return { room, slot };
      }
    }
    const room = getRoom(code || roomCode(), quick);
    if (!room) return { error: 'busy', message: 'The server is full. Try again soon.' };
    const slot = room.connect(send, opts);
    return slot.error ? slot : { room, slot };
  }

  const http = createServer(async (req, res) => {
    const reply = (code, type, body) => {
      res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': dev ? 'no-store' : 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'text/plain', 'Method not allowed');
      let path;
      try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return reply(400, 'text/plain', 'Bad address'); }
      if (path === '/playsync/local') {
        return reply(200, TYPES['.json'], JSON.stringify(self.publicUrl ? { url: self.publicUrl } : dev ? { address: localAddress() } : {}));
      }
      if (path === '/healthz') return reply(200, 'text/plain', 'ok');
      if (path === '/playtest' && dev) return reply(200, TYPES['.html'], await readFile(join(HERE, 'playtest.html')));
      if (path.startsWith('/playsync/')) {
        const f = path.slice(10);
        return BROWSER_FILES.has(f) ? reply(200, TYPES['.js'], await readFile(join(HERE, f))) : reply(404, 'text/plain', 'Not found');
      }
      if (path.includes('\0') || path.split(/[\\/]/).some(p => p.startsWith('.') || p === 'node_modules')) return reply(404, 'text/plain', 'Not found');
      let target = normalize(join(staticRoot, path));
      if (target !== staticRoot && !target.startsWith(staticRoot.endsWith(sep) ? staticRoot : staticRoot + sep)) return reply(404, 'text/plain', 'Not found');
      const info = await stat(target).catch(() => null);
      if (info?.isDirectory()) {
        // Without the last slash, the page would look for its files in the wrong folder.
        if (!path.endsWith('/')) {
          res.writeHead(302, { location: `${encodeURIComponent(basename(target))}/${new URL(req.url, 'http://x').search}` });
          return res.end();
        }
        target = join(target, 'index.html');
      }
      const body = await readFile(target).catch(() => null);
      if (!body) return reply(404, 'text/plain', 'Not found');
      // Game engines export files that are already compressed: game.wasm.gz.
      const packed = { '.gz': 'gzip', '.br': 'br' }[extname(target).toLowerCase()];
      if (packed) res.setHeader('content-encoding', packed);
      return reply(200, TYPES[extname(packed ? target.slice(0, -3) : target).toLowerCase()] || 'application/octet-stream', body);
    } catch (e) {
      log(`[server error] ${e.stack || e}`);
      if (!res.headersSent) reply(500, 'text/plain', 'Server error');
    }
  });

  const wss = new WebSocketServer({ server: http, path: '/playsync/socket', maxPayload: 32 * 1024 });
  wss.on('connection', ws => {
    let joined = null;
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    // Allows the burst after a stall, but not a steady flood.
    let budget = 600, budgetAt = performance.now();
    const send = text => {
      if (ws.readyState !== 1) return;
      // Hopelessly behind: drop them, they'll reconnect with a fresh copy.
      if (ws.bufferedAmount > 4_000_000) return ws.terminate();
      ws.send(text);
    };
    const giveUp = setTimeout(() => { if (!joined) ws.close(); }, 10_000);
    ws.on('message', (data, binary) => {
      const now = performance.now();
      budget = Math.min(600, budget + (now - budgetAt) * 0.15);
      budgetAt = now;
      if (binary || --budget < 0) return ws.close(1008, 'too many messages');
      const text = data.toString();
      if (joined) { if (!joined.room.receive(joined.slot, text)) ws.close(1008, 'bad message'); return; }
      let hello;
      try { hello = JSON.parse(text); } catch { return ws.close(1008, 'bad message'); }
      if (hello?.t !== 'join') return ws.close(1008, 'join first');
      let result;
      try { result = joinRoom(send, hello, () => closeWith(ws, 'You joined from somewhere else.')); }
      catch (e) { reportError('setup', e); result = { error: 'game-error', message: 'The game failed to start. Check the server log.' }; }
      if (result.error) { send(JSON.stringify({ t: 'no', code: result.error, message: result.message })); return closeWith(ws, result.message); }
      joined = result;
    });
    ws.on('close', () => { clearTimeout(giveUp); joined?.room.disconnect(joined.slot, send); });
  });

  const step = 1000 / game.tickRate;
  const loop = setInterval(() => {
    const now = performance.now();
    for (const [code, room] of rooms) {
      if (room.slots.size === 0) {
        // Pause empty rooms; keep them a minute in case someone comes back.
        room.due = now;
        room.emptySince ??= Date.now();
        if (Date.now() - room.emptySince > 60_000) rooms.delete(code);
        continue;
      }
      room.emptySince = null;
      if (now - room.due > step * 5) room.due = now - step; // fell behind: skip, don't spiral
      while (room.due <= now) {
        room.due += step;
        try { room.tick(); } catch (e) { reportError('room', e); }
      }
    }
  }, Math.max(4, step / 4));
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 10_000);

  await new Promise((ok, no) => { http.once('error', no); http.listen(port, host, ok); });
  return Object.assign(self, {
    port: http.address().port, rooms, game,
    async close() {
      clearInterval(loop); clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      http.closeAllConnections();
      await new Promise(ok => http.close(ok));
    },
  });
}
