// MISTAKE: an action is declared async.
export default {
  name: 'Button Race',
  setup: () => ({ players: {}, total: 0 }),
  join(state, player) { state.players[player.id] = { presses: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    async press(state, id) {
      state.players[id].presses += 1;
      state.total += 1;
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['press']] : [] }),
};
