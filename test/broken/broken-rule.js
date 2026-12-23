// MISTAKE: buy() never checks that the player can afford the item.
export default {
  name: 'Cookie Shop',
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { name: player.name, gold: 3, cookies: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    earn(state, id) { state.players[id].gold += 1; },
    buy(state, id) {
      const p = state.players[id];
      p.gold -= 5;
      p.cookies += 1;
    },
  },
  invariants: { noDebt: s => Object.values(s.players).every(p => p.gold >= 0) },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [[ctx.random() < 0.5 ? 'earn' : 'buy']] : [] }),
};
