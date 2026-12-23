// MISTAKE: update() returns a new state instead of changing the one it is given.
export default {
  name: 'Countdown',
  input: { hold: false },
  setup: () => ({ players: {}, left: 60 }),
  join(state, player) { state.players[player.id] = { held: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) if (inputs[id].hold) p.held += ctx.dt;
    return { ...state, left: state.left - ctx.dt };
  },
  bot: (state, me, ctx) => ({ input: { hold: ctx.random() < 0.5 } }),
};
