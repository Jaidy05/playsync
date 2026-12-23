// Plays the game automatically: the game's own bot() if it has one,
// otherwise random inputs and actions.
export function makeBot(game, random, brain) {
  let nextChange = 0, held = {};
  const ctx = {
    random,
    randomInt: (a, b) => a + Math.floor(random() * (b - a + 1)),
    pick: l => l[Math.floor(random() * l.length)],
    shuffle: l => {
      for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
      return l;
    },
  };
  return (core, time) => {
    if (!core.ready) return;
    const think = brain || game.bot;
    if (think) {
      const move = think(core.seen(), core.me, { ...ctx, time }) || {};
      if (move.input) core.setInput(move.input);
      for (const a of move.actions || []) {
        if (typeof a === 'string') core.act(a);
        else if (Array.isArray(a)) core.act(a[0], a[1]);
        else throw new Error('bot() must return { input: {...}, actions: [["name", payload]] }');
      }
      return;
    }
    if (time >= nextChange) {
      nextChange = time + 0.2 + random() * 0.8;
      held = {};
      for (const [k, spec] of Object.entries(game.input)) {
        if (typeof spec.default === 'boolean') held[k] = random() < 0.4;
        else if (typeof spec.default === 'number') {
          const lo = spec.min ?? -1, hi = spec.max ?? 1;
          held[k] = lo + random() * (hi - lo);
        }
      }
      core.setInput(held);
      const names = Object.keys(game.actions);
      if (names.length && random() < 0.7) core.act(ctx.pick(names));
    }
  };
}
