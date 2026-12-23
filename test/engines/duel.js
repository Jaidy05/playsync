// A dodging target, and shots that only count within 10 units of it: that is
// a thirtieth of a second of movement.
export default {
  name: 'Duel', lagCompensation: true, input: { x: { default: 0, min: -1, max: 1 } },
  setup: () => ({ players: {} }),
  join(s, p) { s.players[p.id] = { name: p.name, x: 400 }; },
  leave(s, id) { delete s.players[id]; },
  update(s, inputs, ctx) { for (const [id, p] of Object.entries(s.players)) p.x = Math.max(0, Math.min(800, p.x + inputs[id].x * 300 * ctx.dt)); },
  actions: {
    shoot(s, me, shot, ctx) {
      const seen = ctx.seenBy(me)[shot?.at];
      if (!seen || !Number.isFinite(shot.x)) ctx.reject('bad shot');
      ctx.emit('shot', Math.abs(seen.x - shot.x) < 10, { to: me });
    },
  },
};
