// MISTAKE: the ball holder is passed on in leave(), but nobody is left to pass it to.
export default {
  name: 'Hot Potato',
  input: { wave: false },
  setup: () => ({ players: {}, holder: null }),
  join(state, player) {
    state.players[player.id] = { held: 0, waving: false };
    state.holder ??= player.id;
  },
  leave(state, id) {
    delete state.players[id];
    if (state.holder === id) state.holder = Object.keys(state.players)[0];
  },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) p.waving = inputs[id].wave;
    if (state.holder !== null) state.players[state.holder].held += ctx.dt;
  },
  bot: (state, me, ctx) => ({ input: { wave: ctx.random() < 0.5 } }),
};
