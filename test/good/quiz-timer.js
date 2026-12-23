// Quiz with a countdown: the correct answer stays on the server until the reveal.
const QUESTIONS = [
  { q: '2 + 2?', options: ['3', '4', '5', '22'], answer: 1 },
  { q: 'Capital of France?', options: ['Rome', 'Oslo', 'Paris', 'Bern'], answer: 2 },
  { q: 'Largest planet?', options: ['Jupiter', 'Mars', 'Venus', 'Earth'], answer: 0 },
];
function ask(state, index, ctx) {
  state.index = index % QUESTIONS.length;
  const { q, options, answer } = QUESTIONS[state.index];
  Object.assign(state, { q, options: [...options], answer, phase: 'asking', endsAt: ctx.time + 6 });
  for (const p of Object.values(state.players)) p.choice = null;
}
export default {
  name: 'Pub Quiz',
  maxPlayers: 12,
  setup(ctx) {
    const state = { players: {} };
    ask(state, 0, ctx);
    return state;
  },
  join(state, player) { state.players[player.id] = { name: player.name, score: 0, choice: null }; },
  leave(state, id) { delete state.players[id]; },
  update(state, inputs, ctx) {
    const list = Object.values(state.players);
    if (!list.length) return;
    if (state.phase === 'asking' && (ctx.time >= state.endsAt || list.every(p => p.choice !== null))) {
      for (const p of list) if (p.choice === state.answer) p.score += 1;
      state.phase = 'reveal';
      state.endsAt = ctx.time + 3;
    } else if (state.phase === 'reveal' && ctx.time >= state.endsAt) ask(state, state.index + 1, ctx);
  },
  actions: {
    choose(state, id, option, ctx) {
      const p = state.players[id];
      if (!p || state.phase !== 'asking' || p.choice !== null) ctx.reject('too late');
      if (!Number.isInteger(option) || option < 0 || option > 3) ctx.reject('bad option');
      p.choice = option;
    },
  },
  view(state, me) {
    return {
      ...state,
      answer: state.phase === 'reveal' ? state.answer : null,
      players: Object.fromEntries(Object.entries(state.players).map(([id, p]) =>
        [id, id === me || state.phase === 'reveal' ? p : { ...p, choice: null }])),
    };
  },
  bot(state, me, ctx) {
    const p = state.players[me];
    const canAnswer = state.phase === 'asking' && p && p.choice === null;
    return { actions: canAnswer && ctx.random() < 0.02 ? [['choose', ctx.randomInt(0, 3)]] : [] };
  },
};
