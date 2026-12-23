// MISTAKE: reconnectSeconds is so short that a brief wifi drop loses the seat.
export default {
  name: 'Quick Seats',
  reconnectSeconds: 1,
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { score: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    tap(state, id) { state.players[id].score += 1; },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['tap']] : [] }),
};
