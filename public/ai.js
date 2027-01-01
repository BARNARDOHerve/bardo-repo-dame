// The computer opponent. The page runs it in a worker, so it never freezes the screen;
// Node imports it for the tests. It searches ahead (negamax with alpha-beta pruning),
// one turn deeper at a time until its level's depth or thinking time is reached.
(function (root) {
  if (typeof importScripts === 'function' && !root.DameRules) importScripts('rules.js');

  // careless: how often it just plays any allowed move.
  const LEVELS = {
    easy: { depth: 1, ms: 300, careless: 0.4 },
    medium: { depth: 4, ms: 900, careless: 0 },
    hard: { depth: 12, ms: 1800, careless: 0 },
  };
  const WIN = 1e6;
  const TIMEOUT = Symbol('timeout');
  let deadline = Infinity;

  // Every complete turn open to the player: a step, or a whole run of jumps.
  function turns(state) {
    const found = [];
    for (const move of root.DameRules.legalMoves(state)) {
      const next = root.DameRules.applyMove(state, move.from, move);
      if (next.chain) for (const rest of turns(next)) found.push({ moves: [move, ...rest.moves], state: rest.state });
      else found.push({ moves: [move], state: next });
    }
    return found;
  }

  // How good the board looks to the player about to move: pieces first, then how far the
  // men have come, the guard left on the home row, and a hold on the middle.
  function score(state) {
    let total = 0;
    state.board.forEach((row, r) => row.forEach((piece, c) => {
      if (!piece) return;
      let worth = 320;
      if (!piece.king) {
        const advanced = piece.color === 'white' ? 9 - r : r;
        worth = 100 + advanced * 3 + (advanced === 0 ? 8 : 0);
      }
      if (r >= 3 && r <= 6 && c >= 2 && c <= 7) worth += 4;
      total += piece.color === state.turn ? worth : -worth;
    }));
    return total;
  }

  function search(state, depth, alpha, beta, ply) {
    // A finished game was won by whoever just moved. Sooner wins count for more.
    if (state.result) return state.result.winner === 'draw' ? 0 : ply - WIN;
    if (Date.now() > deadline) throw TIMEOUT;
    // Never stop halfway through an exchange: captures are compulsory, so follow them.
    if (depth <= 0 && (depth <= -6 || !root.DameRules.legalMoves(state)[0]?.cap)) return score(state);
    let best = -Infinity;
    for (const turn of turns(state)) {
      best = Math.max(best, -search(turn.state, depth - 1, -beta, -alpha, ply + 1));
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  }

  // The jumps or step the computer makes, in order; null when it has no move.
  function choose(state, level = 'medium', random = Math.random) {
    const { depth, ms, careless } = LEVELS[level] ?? LEVELS.medium;
    const list = turns(state);
    if (!list.length) return null;
    if (list.length === 1) return list[0].moves;
    if (random() < careless) return list[Math.floor(random() * list.length)].moves;
    // Shuffled, so equally good moves are not always played the same way.
    let order = list.map((turn) => ({ turn, key: random() })).sort((a, b) => a.key - b.key).map((x) => x.turn);
    let chosen = order[0];
    deadline = Date.now() + ms;
    for (let d = 1; d <= depth; d++) {
      let top = -Infinity, pick = null;
      try {
        for (const turn of order) {
          const value = -search(turn.state, d - 1, -Infinity, -top, 1);
          if (value > top) { top = value; pick = turn; }
        }
      } catch (e) {
        if (e !== TIMEOUT) throw e;
        break; // keep the answer from the last depth that finished
      }
      chosen = pick;
      order = [pick, ...order.filter((turn) => turn !== pick)]; // best first prunes more
      if (Math.abs(top) > WIN / 2) break;
    }
    deadline = Infinity;
    return chosen.moves;
  }

  root.DameAI = { choose, turns, LEVELS };
  if (typeof importScripts === 'function') {
    root.onmessage = ({ data }) => root.postMessage({ id: data.id, moves: choose(data.state, data.level) });
  }
})(globalThis);
