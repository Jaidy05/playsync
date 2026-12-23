// MISTAKE: boost is declared and pressed but update() never reads it.
export default {
  name: 'Boost Racer',
  input: { right: false, boost: false },
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) if (inputs[id].right) p.x += 100 * ctx.dt;
  },
  bot: (state, me, ctx) => ({ input: { right: ctx.random() < 0.7, boost: ctx.random() < 0.3 } }),
};
