// Real-time co-op: enemies in an object, shooting, respawn timers, restart.
const W = 600;
export default {
  name: 'Zombie Line',
  maxPlayers: 6,
  input: { move: { default: 0, min: -1, max: 1 } },
  setup: () => ({ players: {}, zombies: {}, nextSpawn: 1, lives: 5, kills: 0 }),
  join(state, player, ctx) { state.players[player.id] = { name: player.name, x: ctx.randomInt(20, W - 20), reloadAt: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) p.x = Math.min(W, Math.max(0, p.x + inputs[id].move * 220 * ctx.dt));
    if (state.lives <= 0 || !Object.keys(state.players).length) return;
    if (ctx.time >= state.nextSpawn) {
      state.nextSpawn = ctx.time + 1.2;
      state.zombies[ctx.id()] = { x: ctx.randomInt(0, W), y: 0, hp: 1 };
    }
    for (const [id, z] of Object.entries(state.zombies)) {
      z.y += 60 * ctx.dt;
      if (z.y >= 300) { delete state.zombies[id]; state.lives -= 1; }
    }
  },
  actions: {
    shoot(state, id, _, ctx) {
      const p = state.players[id];
      if (!p || state.lives <= 0 || ctx.time < p.reloadAt) ctx.reject('cannot shoot now');
      p.reloadAt = ctx.time + 0.4;
      const hit = Object.entries(state.zombies).find(([, z]) => Math.abs(z.x - p.x) < 30);
      if (hit) { delete state.zombies[hit[0]]; state.kills += 1; }
    },
    restart(state, id, _, ctx) {
      if (state.lives > 0) ctx.reject('still playing');
      state.lives = 5; state.kills = 0; state.zombies = {}; state.nextSpawn = ctx.time + 1;
    },
  },
  invariants: { livesRange: s => s.lives >= 0 && s.lives <= 5 },
  bot(state, me, ctx) {
    const p = state.players[me];
    if (!p) return {};
    if (state.lives <= 0) return { actions: ctx.random() < 0.05 ? [['restart']] : [] };
    const low = Object.values(state.zombies).sort((a, b) => b.y - a.y)[0];
    // Sometimes dawdle, so that the team can also lose.
    const move = low && ctx.random() < 0.3 ? Math.sign(low.x - p.x) : 0;
    return { input: { move }, actions: ctx.random() < 0.03 ? [['shoot']] : [] };
  },
};
