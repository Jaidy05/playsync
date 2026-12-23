// Browser client. import { connect } from '/playsync/client.js'
import { ClientCore } from './client-core.js';
import { makeBot } from './bot.js';

export class ConnectError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function notice(text) {
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.textContent = text;
  box.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);max-width:min(90vw,440px);padding:12px 16px;border-radius:10px;background:#111;color:#fff;font:15px/1.4 system-ui,sans-serif;z-index:2147483647';
  document.body.append(box);
  setTimeout(() => box.remove(), 9000);
}

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
export const newRoomCode = () => Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');

/**
 * Join a room and return the live connection.
 * Room comes from options.room, then ?room= in the address, else a new one.
 */
export async function connect(game, options = {}) {
  const page = new URL(location.href);
  const q = page.searchParams;
  const quick = options.room === 'quick';
  let room = quick ? 'quick' : options.room || q.get('room') || newRoomCode();
  const slot = q.get('slot') || '';
  const lag = Number(options.lag ?? q.get('lag') ?? 0) || 0;
  const jitter = Number(options.jitter ?? q.get('jitter') ?? 0) || 0;
  const asBot = options.bot ?? q.get('bot') === '1';
  const server = String(options.server || location.origin).replace(/^http/, 'ws').replace(/\/$/, '');
  const name = options.name || q.get('name') || '';

  const listeners = new Map();
  const fire = (event, data) => { for (const fn of [...(listeners.get(event) || [])]) fn(data); };

  let ws = null, closed = false, retries = 0, build = null, accumulator = 0, last = performance.now(), lastRender = last;
  let settle;
  const ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });

  // Pretend-lag for playtesting. Messages stay in order, like a real socket.
  const delayed = () => {
    // Timers are rounded to the millisecond and can fire out of order, so each
    // timer only says "one more is due" and the queue decides which.
    let free = 0;
    const queue = [];
    return fn => {
      if (!lag && !jitter) return fn();
      const at = Math.max(free, performance.now() + lag / 2 + Math.random() * jitter);
      free = at;
      queue.push(fn);
      setTimeout(() => queue.shift()(), at - performance.now());
    };
  };

  const core = new ClientCore(game, {
    send: text => out(text),
    onEvent: (event, data) => fire(event === '$reject' ? 'reject' : event, data),
  });
  let out = () => {};
  const dt = 1000 / core.game.tickRate;
  const bot = asBot ? makeBot(core.game, Math.random) : null;

  // While testing, "localhost" means something else on a friend's device, so
  // share this computer's address on the local network instead.
  const isLocal = /^(localhost|127\.|\[::1\]|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  let shareOrigin = location.origin, online = !isLocal;
  if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) {
    fetch('/playsync/local').then(r => r.json()).then(({ address, url }) => { if (url) { shareOrigin = url; online = true; } else if (address) shareOrigin = `${location.protocol}//${address}:${location.port}`; }).catch(() => {});
  }

  const net = {
    /** Exact current state. Read it; never change it. */
    get state() { return core.state; },
    /** Your player id. */
    get me() { return core.me; },
    get players() { return core.players; },
    get room() { return room; },
    get connected() { return !!ws && ws.readyState === 1 && core.ready; },
    get shareUrl() {
      const u = new URL(shareOrigin + location.pathname);
      u.searchParams.set('room', room);
      return u.href;
    },
    /** Share or copy the invite link. Works on phones and plain http too. */
    async invite() {
      const url = net.shareUrl;
      if (!online) notice('Test link: it only works for people on your Wi-Fi while this is running. To invite friends anywhere, run: npx playsync share');
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ title: core.game.name, url }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
      }
      try { await navigator.clipboard.writeText(url); return 'copied'; } catch { try { prompt('Copy this link and send it to your friends:', url); } catch { /* some embedded browsers have no prompt */ } return 'shown'; }
    },
    /** State eased for drawing at the screen's frame rate. */
    render() {
      pump();
      const now = performance.now();
      const elapsed = Math.min(0.1, (now - lastRender) / 1000);
      lastRender = now;
      return core.render(Math.min(1, accumulator / dt), elapsed, now / 1000);
    },
    /** Held controls: say what is down right now. */
    setInput(partial) { if (!bot) core.setInput(partial); },
    /** One-off moves: sent exactly once, even across a dropped connection. */
    act(action, payload) { if (!bot) core.act(action, payload); },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    leave() {
      closed = true;
      clearInterval(timer);
      sessionStorage.removeItem(tokenKey());
      if (ws?.readyState === 1) ws.send('{"t":"leave"}');
      ws?.close();
    },
  };

  const tokenKey = () => `playsync:${server}:${room}:${slot}`;

  function pump() {
    const now = performance.now();
    accumulator = Math.min(accumulator + now - last, dt * 5);
    last = now;
    while (accumulator >= dt) {
      accumulator -= dt;
      if (ws?.readyState !== 1 || !core.ready) continue;
      if (bot) bot(core, now / 1000);
      core.step();
    }
  }
  const timer = setInterval(pump, dt / 2);

  // Keys released while the tab is hidden never fire keyup, so let go for them.
  const release = () => { if (!bot) core.setInput(Object.fromEntries(Object.entries(core.game.input).map(([k, v]) => [k, v.default]))); };
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

  function open() {
    const socket = new WebSocket(`${server}/playsync/socket`);
    ws = socket;
    const later = delayed(), sooner = delayed();
    out = text => later(() => { if (socket.readyState === 1) socket.send(text); });
    socket.onopen = () => out(JSON.stringify({ t: 'join', room, name, token: sessionStorage.getItem(tokenKey()) || undefined }));
    socket.onmessage = e => sooner(() => {
      if (ws !== socket || closed) return;
      const head = JSON.parse(e.data);
      if (head.t === 'no') {
        closed = true;
        clearInterval(timer);
        const err = new ConnectError(head.code, head.message);
        settle.reject(err);
        fire('error', err);
        return;
      }
      if (head.t === 'bye') { closed = true; fire('disconnected', { reason: head.why }); return; }
      if (head.t === 'hi') {
        if (build && head.build && build !== head.build) { location.reload(); return; } // dev: code changed
        build = head.build;
        room = head.room;
        sessionStorage.setItem(tokenKey(), head.token);
        if (options.updateUrl !== false && q.get('room') !== room) {
          page.searchParams.set('room', room);
          history.replaceState(null, '', page);
        }
      }
      core.receive(e.data, performance.now() / 1000);
      if (head.t === 's') {
        if (retries) { retries = 0; fire('reconnected'); }
        settle.resolve(net);
        fire('change', core.state);
      }
    });
    socket.onclose = () => {
      if (ws !== socket || closed) return;
      if (!retries) fire('disconnected', { reason: 'connection lost' });
      setTimeout(open, Math.min(5000, 250 * 2 ** retries++) * (0.7 + Math.random() * 0.6));
    };
  }
  open();
  return ready;
}
