// Rules for Straight Face, a bluffing card game for 2 to 6 players.
const RANKS = ['A', 'K', 'Q'];
const WILD = 'J';
const DECK = [...Array(8).fill('A'), ...Array(8).fill('K'), ...Array(8).fill('Q'), ...Array(6).fill(WILD)];
const HAND = 5;
const LIVES = 3;

const alive = (state, id) => state.players[id].lives > 0;
const living = state => state.order.filter(id => alive(state, id));

// The first player after `from` (in seat order) who passes the test.
function after(state, from, test) {
  const n = state.order.length;
  const start = state.order.indexOf(from);
  for (let i = 1; i <= n; i++) {
    const id = state.order[(start + i) % n];
    if (alive(state, id) && test(id)) return id;
  }
  return null;
}

function deal(state, starter, ctx) {
  const deck = ctx.shuffle([...DECK]);
  let next = 0;
  for (const id of state.order) {
    state.players[id].held = alive(state, id) ? deck.slice(next, (next += HAND)) : [];
  }
  state.rank = ctx.pick(RANKS);
  state.round++;
  state.lastPlay = null;
  state.turn = starter;
}

function finishIfWon(state) {
  const left = living(state);
  if (left.length > 1) return false;
  state.phase = 'over';
  state.winner = left.length ? state.players[left[0]].name : null;
  state.turn = null;
  state.lastPlay = null;
  for (const id of state.order) state.players[id].held = [];
  return true;
}

export default {
  name: 'Straight Face',
  maxPlayers: 6,
  reconnectSeconds: 45,

  setup() {
    return { phase: 'lobby', players: {}, order: [], round: 0, rank: null, turn: null, lastPlay: null, reveal: null, winner: null };
  },

  join(state, player) {
    // Anyone who arrives mid-game watches until the next one.
    state.players[player.id] = { name: player.name, lives: state.phase === 'lobby' ? LIVES : 0, held: [] };
    state.order.push(player.id);
  },

  leave(state, playerId, ctx) {
    const wasAlive = alive(state, playerId);
    const starter = state.phase === 'play' && wasAlive
      ? (state.turn === playerId ? after(state, playerId, id => id !== playerId) : state.turn)
      : null;
    delete state.players[playerId];
    state.order.splice(state.order.indexOf(playerId), 1);
    // A player in the game left: cancel the round and deal again.
    if (state.phase === 'play' && wasAlive && !finishIfWon(state)) deal(state, starter, ctx);
  },

  actions: {
    rename(state, playerId, payload, ctx) {
      if (state.phase === 'play') ctx.reject('Change your name between games');
      if (typeof payload !== 'string') ctx.reject('Not a name');
      const name = payload.trim().slice(0, 14);
      if (!name) ctx.reject('Type a name first');
      state.players[playerId].name = name;
    },

    start(state, playerId, payload, ctx) {
      if (state.phase === 'play') ctx.reject('A game is already running');
      if (state.order.length < 2) ctx.reject('You need at least 2 players');
      for (const id of state.order) state.players[id].lives = LIVES;
      state.phase = 'play';
      state.winner = null;
      state.reveal = null;
      deal(state, ctx.pick(state.order), ctx);
    },

    play(state, playerId, payload, ctx) {
      if (state.phase !== 'play' || state.turn !== playerId) ctx.reject('Not your turn');
      if (!payload || payload.round !== state.round) ctx.reject('That hand is gone');
      const hand = state.players[playerId].held;
      const picks = payload.cards;
      if (!Array.isArray(picks) || picks.length < 1 || picks.length > 3) ctx.reject('Play 1 to 3 cards');
      if (new Set(picks).size !== picks.length || !picks.every(i => Number.isInteger(i) && i >= 0 && i < hand.length)) {
        ctx.reject('Those cards are not in your hand');
      }
      // If nobody else holds cards, the next player has to call.
      const next = after(state, playerId, id => id !== playerId && state.players[id].held.length > 0)
        || after(state, playerId, id => id !== playerId);
      state.lastPlay = { by: playerId, count: picks.length, cards: picks.map(i => hand[i]) };
      state.players[playerId].held = hand.filter((_, i) => !picks.includes(i));
      state.turn = next;
    },

    call(state, playerId, payload, ctx) {
      if (state.phase !== 'play' || state.turn !== playerId) ctx.reject('Not your turn');
      const last = state.lastPlay;
      if (!last) ctx.reject('There is nothing to call yet');
      const honest = last.cards.every(c => c === state.rank || c === WILD);
      const loserId = honest ? playerId : last.by;
      const loser = state.players[loserId];
      loser.lives--;
      state.reveal = {
        round: state.round,
        rank: state.rank,
        cards: [...last.cards],
        player: state.players[last.by].name,
        caller: state.players[playerId].name,
        loser: loser.name,
        honest,
        out: loser.lives === 0,
      };
      if (finishIfWon(state)) return;
      deal(state, loser.lives > 0 ? loserId : after(state, loserId, () => true), ctx);
    },
  },

  view(state, me) {
    return {
      ...state,
      lastPlay: state.lastPlay && { by: state.lastPlay.by, count: state.lastPlay.count },
      players: Object.fromEntries(Object.entries(state.players).map(([id, p]) =>
        [id, id === me ? p : { ...p, held: p.held.length }])),
    };
  },

  invariants: {
    seats: s => s.order.length === Object.keys(s.players).length && s.order.every(id => s.players[id]),
    lives: s => s.order.every(id => s.players[id].lives >= 0 && s.players[id].lives <= LIVES),
    turnCanMove: s => s.phase !== 'play' ||
      (!!s.players[s.turn] && s.players[s.turn].lives > 0 && (s.players[s.turn].held.length > 0 || !!s.lastPlay)),
    enoughPlayers: s => s.phase !== 'play' || living(s).length > 1,
  },

  bot(state, me, ctx) {
    const p = state.players[me];
    if (!p) return {};
    if (state.phase !== 'play') {
      if (state.phase === 'lobby' && ctx.random() < 0.02) return { actions: [['rename', 'Bot ' + ctx.randomInt(1, 99)]] };
      if (state.order.length >= 2 && ctx.random() < 0.05) return { actions: [['start', null]] };
      return {};
    }
    if (state.turn !== me || ctx.random() < 0.6) return {};
    if (state.lastPlay && (!p.held.length || ctx.random() < 0.3)) return { actions: [['call', null]] };
    const count = ctx.randomInt(1, Math.min(3, p.held.length));
    // bot() has no ctx.shuffle, so pick distinct positions with ctx.random().
    const left = p.held.map((_, i) => i);
    const cards = Array.from({ length: count }, () => left.splice(Math.floor(ctx.random() * left.length), 1)[0]);
    return { actions: [['play', { cards, round: state.round }]] };
  },
};
