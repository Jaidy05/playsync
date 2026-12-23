// MISTAKE: leave() does not pass state.turnId on.
export default {
  name: 'Pass the Count',
  setup: () => ({ players: {}, count: 0, turnId: null }),
  join(state, player) {
    state.players[player.id] = { added: 0 };
    state.turnId ??= player.id;
  },
  leave(state, id) {
    delete state.players[id];
    
  },
  actions: {
    add(state, id, _, ctx) {
      if (state.turnId !== id) ctx.reject('not your turn');
      state.count += 1;
      state.players[id].added += 1;
      const ids = Object.keys(state.players);
      state.turnId = ids[(ids.indexOf(id) + 1) % ids.length];
    },
  },
  bot: (state, me, ctx) => ({ actions: state.turnId === me && ctx.random() < 0.2 ? [['add']] : [] }),
};
