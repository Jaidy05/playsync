// MISTAKE: the spawn timer lives in a `let` at the top of the file.
let spawnTimer = 0;
export default {
  name: 'Apple Catch',
  input: { left: false, right: false },
  setup: () => ({ players: {}, apples: {} }),
  join(state, player) { state.players[player.id] = { x: 200 }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    spawnTimer += ctx.dt;
    if (spawnTimer > 1.7) {
      spawnTimer = 0;
      state.apples[ctx.id()] = { x: ctx.randomInt(0, 400), y: 0 };
    }
    for (const [id, p] of Object.entries(state.players)) p.x += (inputs[id].right - inputs[id].left) * 150 * ctx.dt;
    for (const [id, a] of Object.entries(state.apples)) if ((a.y += 120 * ctx.dt) > 300) delete state.apples[id];
  },
  bot: (state, me, ctx) => ({ input: { left: ctx.random() < 0.5, right: ctx.random() < 0.5 } }),
};
