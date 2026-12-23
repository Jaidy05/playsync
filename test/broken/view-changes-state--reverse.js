// MISTAKE: view() calls reverse() on the real log to show newest first.
export default {
  name: 'Dice Log',
  setup: () => ({ players: {}, log: [], rolls: 0 }),
  join(state, player) { state.players[player.id] = { name: player.name }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    roll(state, id, _, ctx) {
      state.rolls += 1;
      state.log.push(`#${state.rolls} ${id} rolled ${ctx.randomInt(1, 6)}`);
      if (state.log.length > 8) state.log.shift();
    },
  },
  view: state => ({ ...state, log: state.log.reverse() }),
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['roll']] : [] }),
};
