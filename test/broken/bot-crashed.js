// MISTAKE: bot() assumes there is always another player to chase.
export default {
  name: 'Tag',
  input: { left: false, right: false },
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = { x: ctx.randomInt(0, 400) }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      if (inputs[id].left) p.x -= 100 * ctx.dt;
      if (inputs[id].right) p.x += 100 * ctx.dt;
    }
  },
  bot(state, me) {
    const other = Object.keys(state.players).find(id => id !== me);
    const gap = state.players[other].x - state.players[me].x;
    return { input: { left: gap < 0, right: gap > 0 } };
  },
};
