// MISTAKE: say() trusts the payload to have a text string.
export default {
  name: 'Chat',
  setup: () => ({ players: {}, messages: [] }),
  join(state, player) { state.players[player.id] = { name: player.name }; },
  leave(state, id) { delete state.players[id]; },
  actions: {
    say(state, id, payload) {
      state.messages.push({ from: id, text: payload.text.trim().slice(0, 40) });
      if (state.messages.length > 10) state.messages.shift();
    },
  },
  bot: (state, me, ctx) => ({ actions: ctx.random() < 0.05 ? [['say', { text: ctx.pick(['hi', 'gg', 'nice']) }]] : [] }),
};
