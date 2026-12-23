// What a game engine can ask for. Everything goes in and out as text.
import { ClientCore } from './client-core.js';

let core = null, files = {}, problem = '', out = [];
// The small engine has none, and rules may use it. Browsers keep their own.
globalThis.console ??= { log() {}, warn() {}, error() {}, info() {}, debug() {} };

// Messages to send to the server, one JSON text each.
const sent = () => { const s = JSON.stringify(out); out = []; return s; };

globalThis.playsync = {
  /** { main, files: { name: source } } */
  start(text) {
    const rules = JSON.parse(text);
    files = rules.files;
    core = null;
    problem = '';
    import(rules.main).then(m => { core = new ClientCore(m.default, { send: t => out.push(t) }); })
      .catch(e => { problem = String(e?.message ?? e); });
    return '';
  },
  /** "ready", or why not. */
  status: () => (core ? 'ready' : problem || 'loading'),
  source: name => (Object.hasOwn(files, name) ? files[name] : undefined),
  receive(text) { core.receive(text); return sent(); },
  input(text) { core.setInput(JSON.parse(text)); return ''; },
  act(text) { const [name, payload] = JSON.parse(text); core.act(name, payload ?? undefined); return ''; },
  step() { core.step(); return sent(); },
  /** [progress through the current tick, seconds since the last call] */
  render(text) { const [alpha, elapsed] = JSON.parse(text); return JSON.stringify(core.render(alpha, elapsed)); },
};
