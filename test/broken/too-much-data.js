// MISTAKE: a long sparkle trail per player, kept in arrays that shift every tick.
export default {
  name: 'Sparkle Trails',
  maxPlayers: 16,
  input: { right: false },
  setup: () => ({ players: {} }),
  join(state, player) { state.players[player.id] = { x: 0, trail: [] }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      p.x = (p.x + (inputs[id].right ? 120 : 60) * ctx.dt) % 800;
      p.trail.push({ x: p.x, y: ctx.random() * 100, size: ctx.random() });
      if (p.trail.length > 30) p.trail.shift();
    }
  },
  bot: (state, me, ctx) => ({ input: { right: ctx.random() < 0.5 } }),
};
