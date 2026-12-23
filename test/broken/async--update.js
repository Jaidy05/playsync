// MISTAKE: update() is declared async.
export default {
  name: 'Drift',
  input: { go: false },
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 0 }; },
  leave(state, id) { delete state.players[id]; },
  async update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) if (inputs[id].go) p.x += 50 * ctx.dt;
  },
  bot: (state, me, ctx) => ({ input: { go: ctx.random() < 0.5 } }),
};
