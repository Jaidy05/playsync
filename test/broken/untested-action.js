// MISTAKE: bot() never calls restart, so it is unproven.
export default {
  name: 'First to Ten',
  setup: () => ({ players: {}, winner: null }),
  join(state, player) { state.players[player.id] = { score: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    tap(state, id, _, ctx) {
      if (state.winner) ctx.reject('over');
      if (++state.players[id].score >= 10) state.winner = id;
    },
    restart(state) {
      state.winner = null;
      for (const p of Object.values(state.players)) p.score = 0;
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['tap']] : [] }),
};
