// MISTAKE: the bot always sends a bid that the rules refuse.
export default {
  name: 'Auction',
  setup: () => ({ players: {}, best: 10 }),
  join(state, player) { state.players[player.id] = { waves: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    wave(state, id) { state.players[id].waves += 1; },
    bid(state, id, amount, ctx) {
      if (!Number.isInteger(amount) || amount <= state.best || amount > 1000) ctx.reject('too low');
      state.best = amount;
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['wave'], ['bid', 5]] : [] }),
};
