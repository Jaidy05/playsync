// MISTAKE: view() blanks the other players' picks on the real state (shallow copy).
export default {
  name: 'Rock Paper Scissors',
  maxPlayers: 4,
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { pick: null, throws: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    choose(state, id, pick, ctx) {
      if (!['rock', 'paper', 'scissors'].includes(pick)) ctx.reject('bad pick');
      state.players[id].pick = pick;
      state.players[id].throws += 1;
    },
  },
  view(state, me) {
    const copy = { ...state };
    for (const [id, p] of Object.entries(copy.players)) if (id !== me) p.pick = null;
    return copy;
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['choose', ctx.pick(['rock', 'paper', 'scissors'])]] : [] }),
};
