// Lets an AI agent play one move at a time over local HTTP.
import { createServer } from 'node:http';
import { joinRoom } from './join.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function controlRoom(def, { server, room, name, port, log }) {
  let events = [], input = {}, actions = [], latestHold = 0;
  const player = joinRoom(def, {
    server, room, name, log: m => log(`${name}: ${m}`),
    onEvent: (event, data) => { events.push({ event: event === '$reject' ? 'rejected' : event, data, at: Date.now() }); if (events.length > 100) events.shift(); },
    brain: () => { const move = { input, actions }; actions = []; return move; },
  });
  const { core } = player;
  const http = createServer(async (req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(`${JSON.stringify(body)}\n`); };
    // Only for programs on this computer, not for web pages it has open.
    if (req.headers.origin) return reply(403, { error: 'not for web pages' });
    try {
      if (req.method === 'POST') {
        let text = '';
        for await (const chunk of req) { text += chunk; if (text.length > 1e5) return reply(413, { error: 'too long' }); }
        const move = JSON.parse(text);
        for (const [action] of move.actions || []) {
          if (!Object.hasOwn(core.game.actions, action)) return reply(400, { error: `no action "${action}"`, actions: Object.keys(core.game.actions) });
        }
        actions.push(...(move.actions || []));
        const hold = move.input ? ++latestHold : latestHold;
        if (move.input) input = move.input;
        await sleep(Math.min(10, Math.max(0, Number(move.for) || 0)) * 1000);
        // Let go, unless a newer request has taken over the controls.
        if (move.for && hold === latestHold) {
          input = Object.fromEntries(Object.entries(core.game.input).map(([k, v]) => [k, v.default]));
        }
        await sleep(300); // long enough for the server's answer
      } else {
        const wait = Math.min(60, Number(new URL(req.url, 'http://x').searchParams.get('wait')) || 0);
        const before = JSON.stringify(core.base?.s), until = Date.now() + wait * 1000;
        while (Date.now() < until && JSON.stringify(core.base?.s) === before) await sleep(50);
      }
      const seen = events.map(({ at, ...e }) => ({ ...e, secondsAgo: +((Date.now() - at) / 1000).toFixed(1) })); events = [];
      reply(200, { me: core.me, players: core.players, events: seen, state: core.seen() });
    } catch (e) { reply(400, { error: e.message }); }
  });
  http.on('error', e => { log(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Pick another.` : e.message); player.stop(); process.exit(1); });
  http.listen(port, '127.0.0.1', () => log(`${name} is ready at http://127.0.0.1:${port}/`));
  return { ...player, stop() { player.stop(); http.close(); http.closeAllConnections(); } };
}
