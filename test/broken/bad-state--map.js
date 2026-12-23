// MISTAKE: scores are kept in a Map.
export default {
  name: 'Map Scores',
  setup: () => ({ players: {}, scores: new Map() }),
  join(state, player) { state.players[player.id] = { name: player.name }; state.scores.set(player.id, 0); },
  leave(state, id) { delete state.players[id]; },
  actions: {
    tap(state, id) { state.players[id].taps = (state.players[id].taps || 0) + 1; },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['tap']] : [] }),
};
