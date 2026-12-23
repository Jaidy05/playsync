// MISTAKE: the throttle input has no min and max.
export default {
  name: 'Drag Race',
  input: { throttle: 0 },
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) p.x += inputs[id].throttle * 100 * ctx.dt;
  },
  bot: (state, me, ctx) => ({ input: { throttle: ctx.random() } }),
};
