// MISTAKE: cards are secret but there is no view().
export default {
  name: 'High Card',
  maxPlayers: 4,
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = { hand: [ctx.randomInt(1, 13)], played: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    play(state, id, _, ctx) {
      const p = state.players[id];
      p.played = p.hand.shift();
      p.hand.push(ctx.randomInt(1, 13));
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['play']] : [] }),
};
