// Works on the server, but never finishes on the player's device.
const onServer = typeof process === 'object';
export default {
  name: 'Hangs', input: { x: { default: 0, min: -1, max: 1 } },
  setup: () => ({ players: {} }),
  join(s, p) { s.players[p.id] = { name: p.name, x: 0 }; },
  leave(s, id) { delete s.players[id]; },
  update(s, inputs, ctx) {
    while (!onServer && ctx.tick > 40) { /* forever */ }
    for (const [id, p] of Object.entries(s.players)) p.x += inputs[id].x * 100 * ctx.dt;
  },
};
