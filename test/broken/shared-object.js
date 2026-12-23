// MISTAKE: state.champion holds the player object itself instead of its id.
export default {
  name: 'Click Champion',
  setup: () => ({ players: {}, champion: null }),
  join(state, player) { state.players[player.id] = { name: player.name, score: 0 }; },
  leave(state, id) {
    if (state.champion === state.players[id]) state.champion = null;
    delete state.players[id];
  },
  actions: {
    click(state, id) {
      const p = state.players[id];
      p.score += 1;
      if (!state.champion || p.score > state.champion.score) state.champion = p;
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['click']] : [] }),
};
