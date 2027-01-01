// The computer opponent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/rules.js';
import '../public/ai.js';

const rules = globalThis.DameRules, ai = globalThis.DameAI;

// Official square numbers 1-50.
const at = (number) => {
  const r = Math.floor((number - 1) / 5);
  return { r, c: ((number - 1) % 5) * 2 + (r % 2 ? 0 : 1) };
};
function position(turn, pieces) {
  const board = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (const [color, number, king = false] of pieces) board[at(number).r][at(number).c] = { color, king };
  return rules.createState(board, turn);
}
const play = (state, moves) => moves.reduce((s, m) => rules.applyMove(s, m.from, m), state);

test('at every level the computer makes a complete, allowed turn', () => {
  for (const level of Object.keys(ai.LEVELS)) {
    const after = play(rules.newGame(), ai.choose(rules.newGame(), level));
    assert.equal(after.turn, 'black', level);
    assert.equal(after.chain, null, level);
  }
});

test('it finishes a run of captures', () => {
  const state = position('white', [['white', 28], ['black', 23], ['black', 13], ['black', 1]]);
  const moves = ai.choose(state, 'medium');
  assert.equal(moves.length, 2);
  assert.equal(play(state, moves).turn, 'black');
});

test('it does not give a man away for nothing', () => {
  // 32-28 walks into 23x32; 32-27 does not.
  const state = position('white', [['white', 32], ['white', 45], ['black', 23], ['black', 5]]);
  for (let i = 0; i < 5; i++) {
    const after = play(state, ai.choose(state, 'medium'));
    assert.ok(!rules.legalMoves(after).some((m) => m.cap), 'left a piece to be taken');
  }
});

test('it has no move once the game is over', () => {
  const state = position('white', [['white', 28], ['black', 23]]);
  assert.equal(ai.choose(play(state, ai.choose(state, 'medium')), 'medium'), null);
});

test('a stronger level beats a careless one', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let state = rules.newGame(), turns = 0;
  while (!state.result && turns++ < 120) {
    state = play(state, ai.choose(state, state.turn === 'white' ? 'medium' : 'easy', random));
  }
  const left = (color) => state.board.flat().filter((p) => p?.color === color).length;
  assert.ok(state.result?.winner === 'white' || left('white') > left('black'), `white ${left('white')}, black ${left('black')}`);
});
