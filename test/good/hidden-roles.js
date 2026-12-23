// Hidden roles: one wolf, everyone votes, view() hides other roles until the round ends.
function deal(state, ctx) {
  const ids = Object.keys(state.players);
  const wolf = ids.length >= 3 ? ctx.pick(ids) : null;
  for (const id of ids) Object.assign(state.players[id], { role: wolf ? (id === wolf ? 'wolf' : 'villager') : null, vote: null });
  state.phase = wolf ? 'voting' : 'waiting';
  state.out = null;
}
export default {
  name: 'Werewolf Lite',
  maxPlayers: 8,
  setup: () => ({ players: {}, phase: 'waiting', out: null, endsAt: 0 }),
  join(state, player, ctx) {
    state.players[player.id] = { name: player.name, role: null, vote: null };
    if (state.phase === 'waiting') deal(state, ctx);
  },
  leave(state, id, ctx) {
    delete state.players[id];
    deal(state, ctx);
  },
  actions: {
    vote(state, id, target, ctx) {
      if (state.phase !== 'voting') ctx.reject('not voting now');
      if (typeof target !== 'string' || !Object.hasOwn(state.players, target) || target === id) ctx.reject('bad target');
      state.players[id].vote = target;
      const votes = Object.values(state.players).map(p => p.vote);
      if (votes.some(v => v === null)) return;
      const count = {};
      for (const v of votes) count[v] = (count[v] || 0) + 1;
      state.out = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
      state.phase = 'reveal';
    },
    next(state, id, _, ctx) {
      if (state.phase !== 'reveal') ctx.reject('round not finished');
      deal(state, ctx);
    },
  },
  view(state, me) {
    if (state.phase === 'reveal') return state;
    return {
      ...state,
      players: Object.fromEntries(Object.entries(state.players).map(([id, p]) =>
        [id, id === me ? p : { name: p.name, voted: p.vote !== null }])),
    };
  },
  bot(state, me, ctx) {
    if (ctx.random() > 0.1) return {};
    if (state.phase === 'reveal') return { actions: [['next']] };
    const others = Object.keys(state.players).filter(id => id !== me);
    return { actions: state.phase === 'voting' && others.length ? [['vote', ctx.pick(others)]] : [] };
  },
};
