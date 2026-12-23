// MISTAKE: an expensive simulation for every pair of players, fine with 4, too slow with 16.
export default {
  name: 'Gravity Wells',
  maxPlayers: 16,
  tickRate: 5,
  predict: false,
  input: { pull: false },
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = { x: ctx.randomInt(0, 900), force: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs) {
    for (const [id, p] of Object.entries(state.players)) {
      let force = 0;
      for (const q of Object.values(state.players)) {
        for (let i = 1; i <= 300000; i++) force += Math.sqrt((p.x - q.x) ** 2 + i) / (i * i);
      }
      p.force = inputs[id].pull ? force : 0;
    }
  },
  bot: (state, me, ctx) => ({ input: { pull: ctx.random() < 0.5 } }),
};
