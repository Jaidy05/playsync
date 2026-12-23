// MISTAKE: a random wobble is added to every step of movement, which players' devices cannot guess.
export default {
  name: 'Drunk Walk',
  input: { x: { default: 0, min: -1, max: 1 } },
  secretRandom: true,
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 200 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      p.x += inputs[id].x * 100 * ctx.dt + (ctx.random() - 0.5) * 8;
    }
  },
  bot: (state, me, ctx) => ({ input: { x: ctx.pick([-1, 1]) } }),
};
