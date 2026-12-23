// MISTAKE: the secret path is misspelled, so the hands are not hidden.
export default {
  name: 'Misspelled', secret: ['players.*.crads'],
  setup: () => ({ players: {}, plays: 0 }),
  join(state, player, ctx) { state.players[player.id] = { cards: [ctx.randomInt(1, 9)] }; },
  leave(state, id) { delete state.players[id]; },
  actions: { play(state, id, _, ctx) { state.plays++; state.players[id].cards = [ctx.randomInt(1, 9)]; } },
  bot: (state, me, ctx) => (ctx.random() < 0.1 ? { actions: ['play'] } : {}),
};
