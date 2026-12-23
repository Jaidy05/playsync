// MISTAKE: the action assumes the partner it remembered is still in the game.
export default {
  name: 'High Five',
  setup: () => ({ players: {} }),
  join(state, player) {
    const partner = Object.keys(state.players)[0] ?? null;
    state.players[player.id] = { partner, fives: 0 };
    if (partner) state.players[partner].partner = player.id;
  },
  leave(state, id) { delete state.players[id]; },
  actions: {
    five(state, id, _, ctx) {
      const me = state.players[id];
      if (!me.partner) ctx.reject('no partner');
      state.players[me.partner].fives += 1;
      me.fives += 1;
    },
  },
  bot: (state, me, ctx) => ({ actions: state.players[me]?.partner && ctx.random() < 0.2 ? [['five']] : [] }),
};
