// MISTAKE: view() copies everything, including what it was meant to hide.
export default {
  name: 'See Through',
  setup: () => ({ players: {}, plays: 0 }),
  join(state, player, ctx) { state.players[player.id] = { held: [ctx.randomInt(1, 9)] }; },
  leave(state, id) { delete state.players[id]; },
  actions: { play(state, id, _, ctx) { state.plays++; state.players[id].held = [ctx.randomInt(1, 9)]; } },
  view: state => ({ ...state, players: { ...state.players } }),
  bot: (state, me, ctx) => (ctx.random() < 0.1 ? { actions: ['play'] } : {}),
};
