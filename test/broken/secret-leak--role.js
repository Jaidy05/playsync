// MISTAKE: every player is sent everyone's role (only the page hides them).
export default {
  name: 'Spy Hunt',
  setup: () => ({ players: {}, accusations: 0 }),
  join(state, player) {
    const role = Object.values(state.players).some(p => p.role === 'spy') ? 'agent' : 'spy';
    state.players[player.id] = { role };
  },
  leave(state, id) { delete state.players[id]; },
  actions: {
    accuse(state) { state.accusations += 1; },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.05 ? [['accuse']] : [] }),
};
