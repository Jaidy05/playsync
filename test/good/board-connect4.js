// Turn-based two-player board game with rematch and leave handling.
const W = 7, H = 6;
function wins(board, c, r, who) {
  return [[1, 0], [0, 1], [1, 1], [1, -1]].some(([dx, dy]) => {
    let n = 1;
    for (const s of [1, -1]) {
      for (let i = 1; board[c + dx * i * s]?.[r + dy * i * s] === who; i++) n++;
    }
    return n >= 4;
  });
}
const fresh = () => Array.from({ length: W }, () => []);
export default {
  name: 'Four in a Row',
  maxPlayers: 2,
  smooth: false,
  setup: () => ({ players: {}, board: fresh(), turn: null, winner: null, over: false }),
  join(state, player) {
    state.players[player.id] = { name: player.name, wins: 0 };
    state.turn ??= player.id;
  },
  leave(state, id) {
    delete state.players[id];
    state.board = fresh(); state.over = false; state.winner = null;
    state.turn = Object.keys(state.players)[0] ?? null;
  },
  actions: {
    drop(state, id, col, ctx) {
      if (Object.keys(state.players).length < 2) ctx.reject('waiting for an opponent');
      if (state.over || state.turn !== id) ctx.reject('not your turn');
      if (!Number.isInteger(col) || col < 0 || col >= W || state.board[col].length >= H) ctx.reject('bad column');
      state.board[col].push(id);
      if (wins(state.board, col, state.board[col].length - 1, id)) {
        state.over = true; state.winner = id; state.players[id].wins += 1;
      } else if (state.board.every(c => c.length === H)) state.over = true;
      state.turn = Object.keys(state.players).find(p => p !== id);
    },
    rematch(state, id, _, ctx) {
      if (!state.over) ctx.reject('game still on');
      state.board = fresh(); state.over = false; state.winner = null;
    },
  },
  bot(state, me, ctx) {
    if (ctx.random() > 0.15) return {};
    if (state.over) return { actions: [['rematch']] };
    if (state.turn !== me) return {};
    const open = state.board.flatMap((c, i) => (c.length < H ? [i] : []));
    return { actions: [['drop', ctx.pick(open)]] };
  },
};
