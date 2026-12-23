// MISTAKE: view() hides other hands but forgets the deck.
export default {
  name: 'Draw Game',
  maxPlayers: 4,
  setup: ctx => ({ players: {}, deck: ctx.shuffle(Array.from({ length: 200 }, (_, i) => (i % 13) + 1)) }),
  join(state, player) { state.players[player.id] = { hand: state.deck.splice(0, 3) }; },
  leave(state, id) { state.deck.push(...state.players[id].hand); delete state.players[id]; },
  actions: {
    swap(state, id) {
      const p = state.players[id];
      state.deck.push(p.hand.shift());
      p.hand.push(state.deck.shift());
    },
  },
  view: (state, me) => ({
    ...state,
    players: Object.fromEntries(Object.entries(state.players).map(([id, p]) =>
      [id, id === me ? p : { ...p, hand: p.hand.length }])),
  }),
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['swap']] : [] }),
};
