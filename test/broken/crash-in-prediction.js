// MISTAKE: predict is on although view() hides something update() reads.
export default {
  name: 'Mystery Drops',
  predict: true,
  input: { right: false },
  setup: () => ({ players: {}, queue: [3, 1, 2], next: 0 }),
  join(state, player) { state.players[player.id] = { x: 0 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) if (inputs[id].right) p.x += 100 * ctx.dt;
    state.next = state.queue[Math.floor(ctx.time) % state.queue.length];
  },
  view: state => ({ ...state, queue: undefined }),
  bot: (state, me, ctx) => ({ input: { right: ctx.random() < 0.5 } }),
};
