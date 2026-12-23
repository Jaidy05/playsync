// MISTAKE: every position is added to a trail that is never trimmed.
export default {
  name: 'Snail Trails',
  input: { right: false },
  setup: () => ({ players: {}, trail: [] }),
  join(state, player) { state.players[player.id] = { x: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      if (inputs[id].right) p.x += 40 * ctx.dt;
      if (ctx.tick % 3 === 0) state.trail.push({ x: Math.round(p.x), by: id });
    }
  },
  bot: (state, me, ctx) => ({ input: { right: ctx.random() < 0.7 } }),
};
