// Exercises every shape an update can take: lists that grow and shrink, keys
// that vanish, nulls, big numbers, words in other alphabets.
export default {
  name: 'Odd', tickRate: 20, input: { held: false },
  setup: () => ({ players: {}, list: [], things: {}, n: 0, big: 1e15, text: 'žluťoučký 🐎', maybe: null, nested: [[1, 2], [3]], got: [] }),
  join(s, p) { s.players[p.id] = { name: p.name, x: 0 }; },
  leave(s, id) { delete s.players[id]; },
  update(s, inputs, ctx) {
    s.n++;
    if (ctx.random() < 0.5) s.list.push({ id: ctx.id(), x: ctx.random() * 100 }); else s.list.splice(ctx.randomInt(0, 3), 2);
    if (ctx.random() < 0.5) s.things[ctx.id()] = ctx.pick([null, true, 'a"b\\c\n', -0.000012345, { deep: [ctx.random()] }]);
    else delete s.things[ctx.pick(Object.keys(s.things)) ?? ''];
    s.maybe = s.maybe ? null : { on: true };
    s.nested[1] = ctx.random() < 0.5 ? [ctx.randomInt(0, 9)] : [];
    for (const p of Object.values(s.players)) p.x += 10;
  },
  actions: {
    add(s, id, v) { s.got.push(v); },
    refuse(s, id, v, ctx) { ctx.reject('no "thanks"'); },
    place(s, id, v, ctx) { s.placed = v.at; ctx.emit('placed', v.at); ctx.emit('private', 7, { to: id }); },
  },
};
