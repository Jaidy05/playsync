// MISTAKE: view() depends on a counter outside the state, not only on state and playerId.
let version = 0;
export default {
  name: 'Versioned Board',
  setup: () => ({ players: {}, total: 0 }),
  join(state, player) { state.players[player.id] = { name: player.name }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    add(state) { state.total += 1; },
  },
  view: state => ({ ...state, version: ++version }),
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['add']] : [] }),
};
