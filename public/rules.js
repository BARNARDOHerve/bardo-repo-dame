// International draughts (10x10), following the FMJD Official Rules (Annex 1).
// Shared by the page (local play) and the server (online play).
// The browser loads this as a plain script; Node imports it for the global it sets.
(function (root) {
  const SIZE = 10;
  const DIAGONALS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const inside = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
  const other = (color) => (color === 'white' ? 'black' : 'white');
  const forward = (color) => (color === 'white' ? -1 : 1);
  const lastRow = (color) => (color === 'white' ? 0 : SIZE - 1);
  const id = (square) => square.r * SIZE + square.c;
  // Official numbering of the 50 dark squares, 1 (Black's side) to 50 (White's side).
  const squareNumber = (r, c) => r * 5 + Math.floor(c / 2) + 1;

  // Single jumps from (r, c). Pieces already captured this turn stay on the board until
  // the turn ends (4.11): they block the way and cannot be jumped again (4.8).
  function jumps(board, r, c, taken) {
    const piece = board[r][c];
    const found = [];
    for (const [dr, dc] of DIAGONALS) { // men capture backwards too (4.1)
      let nr = r + dr, nc = c + dc;
      if (piece.king) while (inside(nr, nc) && !board[nr][nc]) { nr += dr; nc += dc; }
      if (!inside(nr, nc) || !board[nr][nc] || board[nr][nc].color === piece.color || taken.has(nr * SIZE + nc)) continue;
      let lr = nr + dr, lc = nc + dc;
      while (inside(lr, lc) && !board[lr][lc]) {
        found.push({ from: { r, c }, r: lr, c: lc, cap: { r: nr, c: nc } });
        if (!piece.king) break; // a king may stop on any empty square beyond (4.3)
        lr += dr;
        lc += dc;
      }
    }
    return found;
  }

  // The most pieces that can still be taken after making this jump, counting the jump.
  function worth(board, jump, taken) {
    const { from, r, c, cap } = jump;
    const piece = board[from.r][from.c];
    board[from.r][from.c] = null;
    board[r][c] = piece;
    taken.add(id(cap));
    let more = 0;
    for (const next of jumps(board, r, c, taken)) more = Math.max(more, worth(board, next, taken));
    taken.delete(id(cap));
    board[r][c] = null;
    board[from.r][from.c] = piece;
    return 1 + more;
  }

  function steps(board, r, c) {
    const piece = board[r][c];
    const found = [];
    for (const [dr, dc] of DIAGONALS) {
      if (!piece.king && dr !== forward(piece.color)) continue;
      let nr = r + dr, nc = c + dc;
      while (inside(nr, nc) && !board[nr][nc]) {
        found.push({ from: { r, c }, r: nr, c: nc, cap: null });
        if (!piece.king) break;
        nr += dr;
        nc += dc;
      }
    }
    return found;
  }

  function squaresOf(board, color) {
    const squares = [];
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (board[r][c]?.color === color) squares.push([r, c]);
    return squares;
  }

  // Every move the player to move may make. Capturing is compulsory, and it must take
  // as many pieces as possible (4.13), a King counting the same as a man.
  function legalMoves(state) {
    if (state.result) return [];
    const { board, chain } = state;
    const taken = new Set(state.taken.map(id));
    const from = chain ? [[chain.r, chain.c]] : squaresOf(board, state.turn);
    const captures = from.flatMap(([r, c]) => jumps(board, r, c, taken)).map((jump) => ({ ...jump, total: worth(board, jump, taken) }));
    if (captures.length) {
      const most = Math.max(...captures.map((m) => m.total));
      return captures.filter((m) => m.total === most);
    }
    return chain ? [] : from.flatMap(([r, c]) => steps(board, r, c));
  }

  const movesFrom = (state, r, c) => legalMoves(state).filter((m) => m.from.r === r && m.from.c === c);

  const positionKey = (board, turn) =>
    turn[0] + board.map((row) => row.map((p) => (p ? (p.king ? p.color[0].toUpperCase() : p.color[0]) : '.')).join('')).join('');

  // Endings against a lone King that have a move limit (6.3 and 6.4).
  function ending(board) {
    const count = (color) => {
      const pieces = squaresOf(board, color).map(([r, c]) => board[r][c]);
      return { all: pieces.length, kings: pieces.filter((p) => p.king).length };
    };
    const white = count('white'), black = count('black');
    for (const [strong, weak] of [[white, black], [black, white]]) {
      if (weak.all !== 1 || weak.kings !== 1 || !strong.kings) continue;
      if (strong.all === 3) return 'sixteen';
      if (strong.all < 3) return 'five';
    }
    return null;
  }

  // Starts a countdown (in single turns) when such an ending first appears. A countdown
  // already running is never restarted, so whichever limit runs out first applies.
  function startLimits(state) {
    const kind = ending(state.board);
    if (kind === 'sixteen') state.limits.sixteen ??= 32;
    if (kind === 'five') state.limits.five ??= 10;
  }

  // quiet counts turns in which only Kings moved and nothing was taken (6.2).
  // seen counts how often each position has come up, for the same player to move (6.1).
  function createState(board, turn) {
    const state = { board, turn, chain: null, taken: [], quiet: 0, seen: { [positionKey(board, turn)]: 1 }, limits: {}, result: null };
    startLimits(state);
    return state;
  }

  function newGame() {
    const board = Array.from({ length: SIZE }, (_, r) =>
      Array.from({ length: SIZE }, (_, c) => ((r + c) % 2 && (r < 4 || r > 5) ? { color: r < 4 ? 'black' : 'white', king: false } : null)));
    return createState(board, 'white'); // White always starts (3.3)
  }

  // Returns the state after the move (one step or one jump), or null if it is not allowed.
  // The input is not changed.
  function applyMove(state, from, to) {
    const move = legalMoves(state).find((m) => m.from.r === from.r && m.from.c === from.c && m.r === to.r && m.c === to.c);
    if (!move) return null;
    const next = JSON.parse(JSON.stringify(state));
    const piece = next.board[from.r][from.c];
    next.board[move.r][move.c] = piece;
    next.board[from.r][from.c] = null;

    if (move.cap) {
      next.taken.push(move.cap);
      if (move.total > 1) { // the same turn goes on
        next.chain = { r: move.r, c: move.c };
        return next;
      }
      for (const { r, c } of next.taken) next.board[r][c] = null;
    }
    const irreversible = next.taken.length > 0 || !piece.king;
    // A man is crowned only if its move ends on the far row (3.5, 4.15).
    if (move.r === lastRow(piece.color)) piece.king = true;
    next.chain = null;
    next.taken = [];
    next.turn = other(state.turn);
    next.quiet = irreversible ? 0 : next.quiet + 1;

    if (!legalMoves(next).length) {
      next.result = { winner: state.turn, reason: squaresOf(next.board, next.turn).length ? 'blocked' : 'captured' };
      return next;
    }
    if (irreversible) next.seen = {}; // earlier positions can never come back
    const key = positionKey(next.board, next.turn);
    next.seen[key] = (next.seen[key] || 0) + 1;
    for (const limit of Object.keys(next.limits)) next.limits[limit]--;

    const reason = next.seen[key] >= 3 ? 'repetition'
      : next.quiet >= 50 ? 'twenty-five-moves'
      : next.limits.five <= 0 ? 'five-moves'
      : next.limits.sixteen <= 0 ? 'sixteen-moves' : null;
    if (reason) next.result = { winner: 'draw', reason };
    else startLimits(next);
    return next;
  }

  root.DameRules = { SIZE, newGame, createState, legalMoves, movesFrom, applyMove, squareNumber };
})(globalThis);
