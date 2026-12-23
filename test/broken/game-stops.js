// MISTAKE: tic-tac-toe with no way to play again.
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
export default {
  name: 'Tic Tac Toe',
  maxPlayers: 2,
  setup: () => ({ players: {}, board: Array(9).fill(null), turn: null, winner: null }),
  join(state, player) { state.players[player.id] = { name: player.name }; state.turn ??= player.id; },
  leave(state, id) {
    delete state.players[id];
    if (state.turn === id) state.turn = Object.keys(state.players)[0] ?? null;
  },
  actions: {
    place(state, id, cell, ctx) {
      if (state.winner || state.turn !== id || state.board[cell] !== null) ctx.reject('not allowed');
      state.board[cell] = id;
      if (LINES.some(l => l.every(i => state.board[i] === id))) state.winner = id;
      state.turn = Object.keys(state.players).find(p => p !== id) ?? id;
    },
  },
  bot(state, me, ctx) {
    const free = state.board.flatMap((v, i) => (v === null ? [i] : []));
    return { actions: state.turn === me && !state.winner && free.length && ctx.random() < 0.2 ? [['place', ctx.pick(free)]] : [] };
  },
};
