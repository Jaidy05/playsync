// MISTAKE: leave() does not take the player out of the turn order.
export default {
  name: 'Pass the Count',
  setup: () => ({ players: {}, count: 0, order: [], turnIndex: 0 }),
  join(state, player) {
    state.players[player.id] = { added: 0 };
    state.order.push(player.id);
  },
  leave(state, id) {
    delete state.players[id];
    
  },
  actions: {
    add(state, id, _, ctx) {
      if (state.order[state.turnIndex] !== id) ctx.reject('not your turn');
      state.count += 1;
      state.players[id].added += 1;
      const ids = Object.keys(state.players);
      state.turnIndex = (state.turnIndex + 1) % state.order.length;
    },
  },
  bot: (state, me, ctx) => ({ actions: state.order[state.turnIndex] === me && ctx.random() < 0.2 ? [['add']] : [] }),
};
