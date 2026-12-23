// MISTAKE: leave() does not pass state.turn on.
export default {
  name: 'Pass the Count',
  setup: () => ({ players: {}, count: 0, turn: null }),
  join(state, player) {
    state.players[player.id] = { added: 0 };
    state.turn ??= player.id;
  },
  leave(state, id) {
    delete state.players[id];
    
  },
  actions: {
    add(state, id, _, ctx) {
      if (state.turn !== id) ctx.reject('not your turn');
      state.count += 1;
      state.players[id].added += 1;
      const ids = Object.keys(state.players);
      state.turn = ids[(ids.indexOf(id) + 1) % ids.length];
    },
  },
  bot: (state, me, ctx) => ({ actions: state.turn === me && ctx.random() < 0.2 ? [['add']] : [] }),
};
