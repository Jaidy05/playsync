// MISTAKE: the host leaves and nobody else becomes host.
export default {
  name: 'Party Lobby',
  setup: () => ({ players: {}, hostId: null, round: 0 }),
  join(state, player) {
    state.players[player.id] = { ready: false };
    state.hostId ??= player.id;
  },
  leave(state, id) { delete state.players[id]; },
  actions: {
    ready(state, id) { state.players[id].ready = !state.players[id].ready; },
    start(state, id, _, ctx) {
      if (state.hostId !== id) ctx.reject('only the host can start');
      state.round += 1;
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [[state.hostId === me ? 'start' : 'ready']] : [] }),
};
