// Dust Yard: top-down shooter. Shots are instant and judged by what the shooter saw.
export const W = 1100, H = 700, R = 16;
const SPEED = 280, RELOAD = 0.16, DAMAGE = 20, WIN = 15;
export const WALLS = [
  { x: 250, y: 140, w: 40, h: 180 }, { x: 810, y: 380, w: 40, h: 180 },
  { x: 440, y: 330, w: 220, h: 40 }, { x: 420, y: 90, w: 160, h: 34 }, { x: 520, y: 576, w: 160, h: 34 },
  { x: 90, y: 470, w: 170, h: 34 }, { x: 840, y: 196, w: 170, h: 34 },
];
const SPAWNS = [[70, 70], [1030, 630], [1030, 70], [70, 630], [550, 230], [550, 480]];

// Distance along a ray to a box, or Infinity.
function rayBox(x, y, dx, dy, b) {
  let near = 0, far = Infinity;
  for (const [o, d, lo, hi] of [[x, dx, b.x, b.x + b.w], [y, dy, b.y, b.y + b.h]]) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return Infinity; continue; }
    const t1 = (lo - o) / d, t2 = (hi - o) / d;
    near = Math.max(near, Math.min(t1, t2)); far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far ? near : Infinity;
}
function rayCircle(x, y, dx, dy, c) {
  const along = (c.x - x) * dx + (c.y - y) * dy;
  const off = Math.abs((c.x - x) * dy - (c.y - y) * dx);
  return along > 0 && off < R ? along - Math.sqrt(R * R - off * off) : Infinity;
}
const wallAt = (x, y, dx, dy) => Math.min(
  ...WALLS.map(b => rayBox(x, y, dx, dy, b)),
  dx > 0 ? (W - x) / dx : dx < 0 ? -x / dx : Infinity, dy > 0 ? (H - y) / dy : dy < 0 ? -y / dy : Infinity);

function spawn(state, p, id) {
  // The corner furthest from everyone else.
  const room = ([x, y]) => Math.min(...Object.entries(state.players).filter(([o, q]) => o !== id && q.hp > 0).map(([, q]) => Math.hypot(q.x - x, q.y - y)), 9999);
  const [x, y] = [...SPAWNS].sort((a, b) => room(b) - room(a))[0];
  Object.assign(p, { x, y, hp: 100, backAt: 0 });
}

export default {
  name: 'Dust Yard',
  maxPlayers: 8,
  lagCompensation: true,
  input: {
    x: { default: 0, min: -1, max: 1 }, y: { default: 0, min: -1, max: 1 },
    angle: { default: 0, min: -3.2, max: 3.2 }, fire: false,
  },
  setup: () => ({ players: {}, seats: 0, winner: null, againAt: 0 }),
  join(state, player) {
    const p = state.players[player.id] = { name: player.name, hue: (state.seats++ * 83 + 12) % 360, x: 0, y: 0, angle: 0, hp: 0, backAt: 0, readyAt: 0, kills: 0 };
    spawn(state, p, player.id);
  },
  leave(state, id) {
    delete state.players[id];
    if (state.winner === id) state.winner = null;
  },
  update(state, inputs, ctx) {
    if (state.winner) {
      if (ctx.time < state.againAt) return;
      state.winner = null;
      for (const [id, p] of Object.entries(state.players)) { p.kills = 0; spawn(state, p, id); }
    }
    for (const [id, p] of Object.entries(state.players)) {
      const i = inputs[id];
      p.angle = i.angle;
      if (p.hp <= 0) { if (ctx.time >= p.backAt) spawn(state, p, id); continue; }
      const l = Math.max(1, Math.hypot(i.x, i.y));
      const hit = (x, y) => x < R || y < R || x > W - R || y > H - R || WALLS.some(b => x > b.x - R && x < b.x + b.w + R && y > b.y - R && y < b.y + b.h + R);
      // One axis at a time, so you slide along walls.
      const nx = p.x + (i.x / l) * SPEED * ctx.dt; if (!hit(nx, p.y)) p.x = nx;
      const ny = p.y + (i.y / l) * SPEED * ctx.dt; if (!hit(p.x, ny)) p.y = ny;
    }
    for (const [id, p] of Object.entries(state.players)) {
      if (!inputs[id].fire || p.hp <= 0 || ctx.time < p.readyAt) continue;
      p.readyAt = ctx.time + RELOAD;
      const dx = Math.cos(p.angle), dy = Math.sin(p.angle);
      let far = wallAt(p.x, p.y, dx, dy), target = null;
      for (const [other, seen] of Object.entries(ctx.seenBy(id))) {
        if (other === id || state.players[other].hp <= 0) continue;
        const d = rayCircle(p.x, p.y, dx, dy, seen);
        if (d < far) { far = d; target = other; }
      }
      ctx.emit('shot', { by: id, x: p.x, y: p.y, x2: p.x + dx * far, y2: p.y + dy * far, target });
      if (!target) continue;
      const t = state.players[target];
      t.hp -= DAMAGE;
      if (t.hp > 0) continue;
      t.hp = 0; t.backAt = ctx.time + 2; p.kills++;
      ctx.emit('kill', { by: id, target });
      if (p.kills >= WIN) { state.winner = id; state.againAt = ctx.time + 5; return; }
    }
  },
  invariants: { health: s => Object.values(s.players).every(p => p.hp >= 0 && p.hp <= 100) },
  bot(state, me, { time }) {
    const p = state.players[me];
    if (!p) return {};
    const foes = Object.entries(state.players).filter(([id, q]) => id !== me && q.hp > 0).map(([, q]) => q)
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    const f = foes[0], turn = Math.floor(time * 1.3 + p.hue) % 4;
    const strafe = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn];
    if (!f) return { input: { x: strafe[0], y: strafe[1], fire: false } };
    const d = Math.hypot(f.x - p.x, f.y - p.y) || 1, dx = (f.x - p.x) / d, dy = (f.y - p.y) / d;
    const clear = wallAt(p.x, p.y, dx, dy) > d;
    return { input: { x: strafe[0] + (clear ? 0 : dx), y: strafe[1] + (clear ? 0 : dy), angle: Math.atan2(dy, dx), fire: clear } };
  },
};
