// MISTAKE: the action returns a new state (React/Redux habit) instead of changing it.
export default {
  name: 'Team Counter',
  setup: () => ({ players: {}, total: 0 }),
  join(state, player) { state.players[player.id] = { name: player.name }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    add(state) {
      return { ...state, total: state.total + 1 };
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['add']] : [] }),
};
