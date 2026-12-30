// International draughts rules (FMJD Official Rules, Annex 1). Article numbers in brackets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/rules.js';

const rules = globalThis.DameRules;

// pieces use official square numbers 1-50: ['white', 28] or ['black', 17, 'king']
const at = (number) => {
  const r = Math.floor((number - 1) / 5);
  return { r, c: ((number - 1) % 5) * 2 + (r % 2 ? 0 : 1) };
};
function position(turn, pieces) {
  const board = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (const [color, number, king] of pieces) board[at(number).r][at(number).c] = { color, king: king === 'king' };
  return rules.createState(board, turn);
}
const name = (square) => rules.squareNumber(square.r, square.c);
const options = (state) => rules.legalMoves(state).map((m) => `${name(m.from)}${m.cap ? 'x' : '-'}${name(m)}`).sort();
const play = (state, ...squares) => {
  for (let i = 1; i < squares.length; i++) {
    state = rules.applyMove(state, at(squares[i - 1]), at(squares[i]));
    assert.ok(state, `${squares[i - 1]} to ${squares[i]} should be allowed`);
  }
  return state;
};
const piece = (state, number) => state.board[at(number).r][at(number).c];

test('the board starts with 20 men each and White moves first (2, 3.3)', () => {
  const state = rules.newGame();
  assert.equal(state.turn, 'white');
  assert.equal(state.board.flat().filter((p) => p?.color === 'white').length, 20);
  assert.equal(state.board.flat().filter((p) => p?.color === 'black').length, 20);
  assert.ok(piece(state, 46) && piece(state, 5) && !piece(state, 23) && !piece(state, 28));
  assert.equal(options(state).length, 9);
});

// Counts every possible sequence of whole turns. The expected numbers are the published
// reference counts for the international starting position, agreed by independent engines.
test('move generation matches the reference counts to depth 5', () => {
  const turns = (state, out = new Map()) => {
    for (const m of rules.legalMoves(state)) {
      const next = rules.applyMove(state, m.from, m);
      if (next.chain) turns(next, out);
      else out.set(JSON.stringify(next.board), next);
    }
    return out;
  };
  const count = (state, depth) => {
    const found = [...turns(state).values()];
    return depth === 1 ? found.length : found.reduce((sum, next) => sum + count(next, depth - 1), 0);
  };
  assert.deepEqual([1, 2, 3, 4, 5].map((d) => count(rules.newGame(), d)), [9, 81, 658, 4265, 27117]);
});

test('men move forward only but capture in both directions (3.4, 4.1)', () => {
  assert.deepEqual(options(position('white', [['white', 28], ['black', 1]])), ['28-22', '28-23']);
  assert.deepEqual(options(position('white', [['white', 28], ['black', 33]])), ['28x39']);
});

test('the capture taking the most pieces is compulsory, a king counting as one (4.13, 4.14)', () => {
  // 28 can take two men; 30 could take a single king.
  const state = position('white', [['white', 28], ['white', 35], ['black', 23], ['black', 13], ['black', 30, 'king']]);
  assert.deepEqual(options(state), ['28x19']);
  assert.equal(rules.applyMove(state, at(35), at(24)), null);
});

test('captured pieces stay on the board until the turn ends (4.11)', () => {
  let state = position('white', [['white', 28], ['black', 23], ['black', 13], ['black', 1]]);
  state = play(state, 28, 19);
  assert.equal(state.turn, 'white');
  assert.ok(piece(state, 23), 'still there during the capture');
  state = play(state, 19, 8);
  assert.equal(state.turn, 'black');
  assert.ok(!piece(state, 23) && !piece(state, 13));
});

test('a man that only passes the far row is not crowned (4.15)', () => {
  let state = position('white', [['white', 11], ['black', 7], ['black', 8], ['black', 45]]);
  state = play(state, 11, 2, 13);
  assert.equal(piece(state, 13).king, false);
});

test('a man that stops on the far row is crowned (3.5)', () => {
  const state = play(position('white', [['white', 7], ['black', 45]]), 7, 1);
  assert.equal(piece(state, 1).king, true);
});

test('a king flies along the diagonal and may stop anywhere beyond the piece it takes (3.9, 4.3)', () => {
  assert.equal(options(position('white', [['white', 46, 'king'], ['black', 1]])).length, 9);
  assert.deepEqual(options(position('white', [['white', 46, 'king'], ['black', 28], ['black', 1]])), ['46x10', '46x14', '46x19', '46x23', '46x5']);
});

test('the same captured piece cannot be jumped twice (4.8)', () => {
  const state = position('white', [['white', 46, 'king'], ['black', 28]]);
  const after = play(state, 46, 23);
  assert.equal(after.chain, null);
  assert.equal(after.result.winner, 'white');
});

test('a player with no move loses (7.2.2)', () => {
  const state = play(position('white', [['white', 50], ['white', 11], ['black', 45]]), 11, 7);
  assert.deepEqual(state.result, { winner: 'white', reason: 'blocked' });
});

const kingsDance = (state, turns) => {
  // Each side shuttles one king; stops as soon as the game ends.
  const routes = { white: [46, 41], black: [3, 9] };
  const step = { white: 0, black: 0 };
  for (let i = 0; i < turns && !state.result; i++) {
    const side = state.turn, route = routes[side];
    state = play(state, route[step[side] % 2], route[(step[side] + 1) % 2]);
    step[side]++;
  }
  return state;
};

test('the third time the same position comes up is a draw (6.1)', () => {
  const state = position('white', [['white', 46, 'king'], ['white', 36], ['black', 3, 'king'], ['black', 15]]);
  assert.equal(kingsDance(state, 7).result, null);
  assert.deepEqual(kingsDance(state, 8).result, { winner: 'draw', reason: 'repetition' });
});

test('25 moves each with only kings moving is a draw (6.2)', () => {
  const state = position('white', [['white', 46, 'king'], ['white', 36], ['black', 3, 'king'], ['black', 15]]);
  state.quiet = 49;
  assert.equal(play(state, 46, 41).result.reason, 'twenty-five-moves');
  state.quiet = 49;
  assert.equal(play(state, 36, 31).quiet, 0, 'moving a man restarts the count');
});

test('three pieces against a lone king are limited to 16 moves each (6.3)', () => {
  const state = position('white', [['white', 46, 'king'], ['white', 47, 'king'], ['white', 48, 'king'], ['black', 3, 'king']]);
  assert.equal(state.limits.sixteen, 32);
  state.limits.sixteen = 2;
  const one = play(state, 46, 41);
  assert.equal(one.result, null);
  assert.equal(play(one, 3, 9).result.reason, 'sixteen-moves');
});

test('one or two pieces against a lone king are limited to 5 moves each (6.4)', () => {
  for (const extra of [[], [['white', 36]], [['white', 37, 'king']]]) {
    const state = position('white', [['white', 46, 'king'], ['black', 5, 'king'], ...extra]);
    assert.equal(state.limits.five, 10);
    state.limits.five = 1;
    assert.equal(play(state, 46, 41).result.reason, 'five-moves');
  }
  assert.equal(position('white', [['white', 46, 'king'], ['black', 5]]).limits.five, undefined, 'a lone man is not a lone king');
});

test('winning on the last allowed move beats the move limit (6.3)', () => {
  const state = position('white', [['white', 46, 'king'], ['black', 28, 'king']]);
  state.limits.five = 1;
  assert.equal(play(state, 46, 23).result.winner, 'white');
});
