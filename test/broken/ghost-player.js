// MISTAKE: leave() forgets to remove the player.
export default {
  name: 'Cheer Meter',
  setup: () => ({ players: {}, cheers: 0 }),
  join(state, player) { state.players[player.id] = { name: player.name, cheers: 0 }; },
  leave() {},
  actions: {
    cheer(state, id) { state.players[id].cheers += 1; state.cheers += 1; },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['cheer']] : [] }),
};
