// The rules. This same file runs on the server and on every player's device.
// Change `state` directly. Use ctx.random() and ctx.time, never Math.random() or Date.
const SIZE = { w: 800, h: 500 };
const SPEED = 260;

export default {
  name: 'Coin Dash',
  maxPlayers: 8,

  // What each player is holding down right now.
  input: { x: { default: 0, min: -1, max: 1 }, y: { default: 0, min: -1, max: 1 } },

  setup(ctx) {
    return { size: SIZE, players: {}, coin: { x: 400, y: 250 } };
  },

  join(state, player, ctx) {
    state.players[player.id] = {
      name: player.name,
      x: ctx.randomInt(40, SIZE.w - 40),
      y: ctx.randomInt(40, SIZE.h - 40),
      hue: ctx.randomInt(0, 359),
      score: 0,
    };
  },

  leave(state, playerId) {
    delete state.players[playerId];
  },

  // Runs 30 times a second.
  update(state, inputs, ctx) {
    for (const [id, p] of Object.entries(state.players)) {
      const { x, y } = inputs[id];
      const length = Math.max(1, Math.hypot(x, y));
      p.x = Math.min(SIZE.w - 16, Math.max(16, p.x + (x / length) * SPEED * ctx.dt));
      p.y = Math.min(SIZE.h - 16, Math.max(16, p.y + (y / length) * SPEED * ctx.dt));
      if (Math.hypot(p.x - state.coin.x, p.y - state.coin.y) < 28) {
        p.score++;
        state.coin = { x: ctx.randomInt(30, SIZE.w - 30), y: ctx.randomInt(30, SIZE.h - 30) };
        ctx.emit('coin', { by: id });
      }
    }
  },

  // Plays automatically for `playsync check` and the playtest page.
  bot(state, me) {
    const p = state.players[me];
    if (!p) return {};
    const toward = d => (Math.abs(d) < 6 ? 0 : Math.sign(d));
    return { input: { x: toward(state.coin.x - p.x), y: toward(state.coin.y - p.y) } };
  },
};
