// MISTAKE: players are class instances.
class Ship {
  constructor(x) { this.x = x; this.thrust = 0; }
}
export default {
  name: 'Ships',
  input: { thrust: false },
  setup: () => ({ players: {} }),
  join(state, player, ctx) { state.players[player.id] = new Ship(ctx.randomInt(0, 300)); },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, s] of Object.entries(state.players)) {
      s.thrust = inputs[id].thrust ? 1 : 0;
      s.x += s.thrust * 90 * ctx.dt;
    }
  },
  bot: (state, me, ctx) => ({ input: { thrust: ctx.random() < 0.5 } }),
};
