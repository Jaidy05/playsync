// MISTAKE: the target id is used as a key without checking it is a real player.
export default {
  name: 'Likes',
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { likes: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: { like(state, id, target) { state.players[target].likes += 1; } },
  bot: (state, me, ctx) => (ctx.random() < 0.1 ? { actions: [['like', ctx.pick(Object.keys(state.players))]] } : {}),
};
