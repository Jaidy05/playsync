// MISTAKE: ids come from a top-level counter shared by every room.
let nextId = 1;
export default {
  name: 'Stamp Wall',
  setup: () => ({ players: {}, stamps: {} }),
  join(state, player) { state.players[player.id] = { mine: 0 }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    stamp(state, id) {
      state.stamps[`s${nextId++}`] = id;
      const keys = Object.keys(state.stamps);
      if (keys.length > 30) delete state.stamps[keys[0]];
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.1 ? [['stamp']] : [] }),
};
