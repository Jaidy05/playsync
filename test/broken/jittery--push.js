// MISTAKE: players shove each other hard, so movement depends on everyone else.
export default {
  name: 'Bumper Blobs',
  input: { x: { default: 0, min: -1, max: 1 } },
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = { x: ctx.randomInt(190, 210) }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      p.x += inputs[id].x * 200 * ctx.dt;
      for (const [other, q] of Object.entries(state.players)) {
        if (other !== id && Math.abs(p.x - q.x) < 60) p.x += (p.x >= q.x ? 1 : -1) * 400 * ctx.dt;
      }
      p.x = Math.min(400, Math.max(0, p.x));
    }
  },
  bot: (state, me) => ({ input: { x: Math.sign(200 - (state.players[me]?.x ?? 200)) } }),
};
