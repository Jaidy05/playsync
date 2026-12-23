// Lantern Climb: race to light the lantern at the top. Land on heads to bounce.
export const W = 960, H = 540, PW = 26, PH = 34;
const RUN = 270, ACCEL = 2400, GRAVITY = 1900, JUMP = 690;
const COYOTE = 0.09;   // still allowed to jump just after leaving a ledge
const BUFFER = 0.11;   // a jump pressed just before landing still counts

const START = { x: 60, y: 440 };
export const LANTERN = { x: 822, y: 62 };
const FIXED = [
  { x: 0, y: 500, w: 960, h: 40 },
  { x: 200, y: 420, w: 130, h: 16 },
  { x: 700, y: 330, w: 150, h: 16 },
  { x: 60, y: 210, w: 130, h: 16 },
  { x: 760, y: 110, w: 150, h: 16 },
];
const MOVING = [
  { id: 'a', w: 110, h: 16, x: 400, y: 372, dx: 110, dy: 0, period: 5 },
  { id: 'b', w: 110, h: 16, x: 400, y: 262, dx: 170, dy: 0, period: 6.5 },
  { id: 'c', w: 100, h: 16, x: 470, y: 160, dx: 170, dy: 0, period: 7 },
];
const place = (m, t) => ({ x: m.x + Math.sin((t / m.period) * Math.PI * 2) * m.dx, y: m.y, w: m.w, h: m.h });
const overlapsX = (p, q) => p.x + PW / 2 > q.x && p.x - PW / 2 < q.x + q.w;

function spawn(p, n) {
  Object.assign(p, { x: START.x + (n % 6) * 34, y: START.y, vx: 0, vy: 0, ground: false, ride: null, coyote: 0, buffer: 0, held: false, stunned: 0, safe: 0 });
}

export default {
  name: 'Lantern Climb',
  maxPlayers: 6,
  input: { move: { default: 0, min: -1, max: 1 }, jump: false },

  setup: () => ({
    players: {}, seats: 0, solid: FIXED,
    moving: Object.fromEntries(MOVING.map(m => [m.id, place(m, 0)])),
    round: 1, winner: null, nextRoundAt: 0,
  }),

  join(state, player, ctx) {
    const n = state.seats++;
    state.players[player.id] = { name: player.name, hue: (n * 67 + 20) % 360, wins: 0, face: 1 };
    spawn(state.players[player.id], n);
  },

  leave(state, id) { delete state.players[id]; },

  update(state, inputs, ctx) {
    const dt = ctx.dt, shift = {};
    for (const m of MOVING) {
      const next = place(m, ctx.time);
      shift[m.id] = next.x - state.moving[m.id].x;
      state.moving[m.id] = next;
    }
    if (state.winner && ctx.time >= state.nextRoundAt) {
      state.winner = null;
      state.round++;
      Object.values(state.players).forEach(spawn);
    }

    for (const [id, p] of Object.entries(state.players)) {
      const { move, jump } = inputs[id];
      p.stunned = Math.max(0, p.stunned - dt);
      p.safe = Math.max(0, p.safe - dt);
      const want = p.stunned ? 0 : move * RUN;
      p.vx += Math.max(-ACCEL * dt, Math.min(ACCEL * dt, want - p.vx));
      if (move) p.face = Math.sign(move);

      p.coyote = p.ground ? COYOTE : Math.max(0, p.coyote - dt);
      p.buffer = jump && !p.held ? BUFFER : Math.max(0, p.buffer - dt);
      if (!jump && p.held && p.vy < -260) p.vy = -260; // let go early for a short hop
      p.held = jump;
      if (p.buffer && p.coyote && !p.stunned) {
        p.vy = -JUMP; p.buffer = p.coyote = 0; p.ground = false; p.ride = null;
        ctx.emit('jump', { by: id });
      }

      const wasFeet = p.y + PH / 2;
      p.vy = Math.min(900, p.vy + GRAVITY * dt);
      p.x = Math.max(PW / 2, Math.min(W - PW / 2, p.x + p.vx * dt + (p.ride ? shift[p.ride] : 0)));
      p.y += p.vy * dt;
      p.ground = false; p.ride = null;
      // Ledges are solid from above only, so you can jump up through them.
      const ledges = [...state.solid.map(s => [null, s]), ...Object.entries(state.moving)];
      for (const [ride, s] of ledges) {
        if (p.vy >= 0 && overlapsX(p, s) && wasFeet <= s.y + 2 && p.y + PH / 2 >= s.y) {
          p.y = s.y - PH / 2; p.vy = 0; p.ground = true; p.ride = ride;
        }
      }
      for (const [other, q] of Object.entries(state.players)) {
        const feet = p.y + PH / 2, head = q.y - PH / 2;
        if (other !== id && p.vy > 60 && Math.abs(p.x - q.x) < PW && feet > head && feet < head + 18 && !q.safe) {
          p.vy = -JUMP * 0.8; q.stunned = 0.5; q.safe = 1.6; // time to get away before the next one
          q.vy = Math.max(q.vy, 200);
          ctx.emit('stomp', { x: q.x, y: q.y });
        }
      }
      if (!state.winner && Math.hypot(p.x - LANTERN.x, p.y - LANTERN.y) < 36) {
        state.winner = id; p.wins++; state.nextRoundAt = ctx.time + 3;
        ctx.emit('win', { by: id });
      }
    }
    if (state.winner && !state.players[state.winner]) state.winner = null;
  },

  invariants: {
    inWorld: s => Object.values(s.players).every(p => p.x >= 0 && p.x <= W && p.y < H) || 'a player is outside the level',
  },

  // Follows the route upward, one ledge at a time.
  bot(state, me, ctx) {
    const p = state.players[me];
    if (!p) return {};
    const route = [state.solid[1], state.moving.a, state.solid[2], state.moving.b, state.solid[3], state.moving.c, state.solid[4]];
    const feet = p.y + PH / 2;
    const goal = route.find(r => r.y < feet - 4) || { x: LANTERN.x - 10, w: 20, y: 0 };
    const dx = goal.x + goal.w / 2 - p.x;
    const near = Math.abs(dx) < goal.w / 2 + 120;
    const under = p.ground && [...state.solid.slice(1), ...Object.values(state.moving)].find(s => Math.abs(s.y - feet) < 2 && overlapsX(p, s));
    const dir = Math.abs(dx) < 8 ? 0 : Math.sign(dx);
    // Wait at the edge until the next ledge is close enough.
    const edge = under && (dir > 0 ? under.x + under.w - p.x : p.x - under.x) < 45;
    return { input: { move: edge && !near ? 0 : dir, jump: p.ground ? near && (edge || ctx.random() < 0.2) : p.vy < 0 } };
  },
};
