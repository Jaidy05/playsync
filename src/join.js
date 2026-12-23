// A computer player that joins a real room over the network, like a person would.
import WebSocket from 'ws';
import { ClientCore } from './client-core.js';
import { makeBot } from './bot.js';

export function joinRoom(def, { server, room, name, brain, log = () => {}, onEvent = () => {} }) {
  let ws, token, tries = 0, stopped = false, lastError = '', ticks = 0;
  const core = new ClientCore(def, { send: t => { if (ws.readyState === 1) ws.send(t); }, onEvent });
  const play = makeBot(core.game, Math.random, brain);
  const dt = 1000 / core.game.tickRate, start = performance.now();
  const timer = setInterval(() => {
    let todo = Math.floor((performance.now() - start) / dt) - ticks;
    ticks += todo;
    if (ws?.readyState !== 1 || !core.ready) return;
    for (todo = Math.min(todo, 5); todo > 0; todo--) {
      // A bad brain should not kill the player, only make it stand still.
      try { play(core, performance.now() / 1000); }
      catch (e) { if (e.message !== lastError) log(`brain error: ${lastError = e.message}`); }
      core.step();
    }
  }, dt / 2);
  const stop = () => { stopped = true; clearInterval(timer); ws.close(); };
  const open = () => {
    ws = new WebSocket(`${server.replace(/^http/, 'ws')}/playsync/socket`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', room, name, token })));
    ws.on('message', data => {
      const text = data.toString(), m = JSON.parse(text);
      if (m.t === 'no') { log(m.message); return stop(); }
      if (m.t === 'bye') return stop();
      if (m.t === 'hi') { token = m.token; tries = 0; log(`joined room ${m.room} as ${m.you}`); }
      core.receive(text, performance.now() / 1000);
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      if (stopped) return;
      if (++tries > 8) { log('the room is gone'); return stop(); }
      setTimeout(open, 250 * 2 ** Math.min(tries, 4));
    });
  };
  open();
  return { core, stop, leave() { if (ws.readyState === 1) ws.send('{"t":"leave"}'); stop(); } };
}
