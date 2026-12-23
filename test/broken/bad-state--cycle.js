// MISTAKE: players store each other as objects, so two duellists form a loop.
export default {
  name: 'Duel Targets',
  maxPlayers: 4,
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { id: player.id, target: null }; },
  leave(state, id) {
    delete state.players[id];
    for (const p of Object.values(state.players)) if (p.target?.id === id) p.target = null;
  },
  actions: {
    aim(state, id, other, ctx) {
      if (typeof other !== 'string' || !Object.hasOwn(state.players, other) || other === id) ctx.reject('no such target');
      state.players[id].target = state.players[other];
    },
  },
  bot(state, me, ctx) {
    const others = Object.keys(state.players).filter(id => id !== me);
    return { actions: others.length && ctx.random() < 0.1 ? [['aim', ctx.pick(others)]] : [] };
  },
};
