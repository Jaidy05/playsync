// MISTAKE: normalising the direction divides by zero when nothing is pressed.
export default {
  name: 'Arena Move',
  input: { x: { default: 0, min: -1, max: 1 }, y: { default: 0, min: -1, max: 1 } },
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = { x: ctx.randomInt(0, 500), y: ctx.randomInt(0, 500) }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      const { x, y } = inputs[id];
      const length = Math.hypot(x, y);
      p.x += (x / length) * 200 * ctx.dt;
      p.y += (y / length) * 200 * ctx.dt;
    }
  },
  bot: (state, me, ctx) => ({ input: { x: ctx.pick([-1, 0, 1]), y: ctx.pick([-1, 0, 1]) } }),
};
