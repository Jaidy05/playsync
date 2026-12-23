// MISTAKE: Date.now() used to remember when the gem was taken.
export default {
  name: 'Gem Hunt',
  input: { left: false, right: false },
  setup: () => ({ players: {}, gem: { x: 100 }, since: 0 }),
  join(state, player) { state.players[player.id] = { x: 0, score: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      if (inputs[id].left) p.x = Math.max(0, p.x - 200 * ctx.dt);
      if (inputs[id].right) p.x = Math.min(400, p.x + 200 * ctx.dt);
      if (Math.abs(p.x - state.gem.x) < 10) {
        p.score += 1;
        state.since = Date.now();
        state.gem.x = ctx.randomInt(0, 400);
      }
    }
  },
  bot(state, me) {
    const p = state.players[me];
    if (!p) return {};
    return { input: { left: p.x > state.gem.x, right: p.x < state.gem.x } };
  },
};
