// MISTAKE: bot() never presses jump.
export default {
  name: 'Hopper',
  input: { right: false, jump: false },
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 0, y: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      if (inputs[id].right) p.x += 100 * ctx.dt;
      p.y = inputs[id].jump ? 40 : 0;
    }
  },
  bot: (state, me, ctx) => ({ input: { right: ctx.random() < 0.5 } }),
};
