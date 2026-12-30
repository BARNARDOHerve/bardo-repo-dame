// Ratings and records worked out from finished games.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standings, START_RATING } from '../stats.js';

const game = (white_id, black_id, winner) => ({ white_id, black_id, winner, reason: 'resigned', finished_at: new Date() });

test('a win between equal players moves 16 points from the loser to the winner', () => {
  const players = standings([game('a', 'b', 'white')]);
  assert.equal(players.get('a').rating, START_RATING + 16);
  assert.equal(players.get('b').rating, START_RATING - 16);
  assert.deepEqual([players.get('a').won, players.get('b').lost, players.get('a').played], [1, 1, 1]);
});

test('beating a stronger player is worth more, and a draw favours the weaker one', () => {
  const strong = [game('a', 'b', 'white'), game('a', 'b', 'white')];
  const upset = standings([...strong, game('a', 'b', 'black')]).get('b').history.at(-1);
  assert.ok(upset.change > 16, `upset was worth ${upset.change}`);
  const drawn = standings([...strong, game('a', 'b', 'draw')]);
  assert.ok(drawn.get('b').history.at(-1).change > 0);
  assert.equal(drawn.get('a').rating + drawn.get('b').rating, START_RATING * 2, 'points are only ever exchanged');
});

test('each player keeps their own history and best rating', () => {
  const players = standings([game('a', 'b', 'white'), game('b', 'a', 'white')]);
  const a = players.get('a');
  assert.deepEqual(a.history.map((g) => [g.color, g.result]), [['white', 'won'], ['black', 'lost']]);
  assert.equal(a.peak, START_RATING + 16);
  assert.ok(a.rating < a.peak);
});
