// The signed-in player's dashboard: rating, record and leaderboard, all worked out from
// finished online games. Nothing extra is stored, so it cannot drift from the results.
export const START_RATING = 1200;
const K = 32; // the most one game can move a rating

const emptyRecord = () => ({ played: 0, won: 0, lost: 0, drawn: 0 });
const count = (record, result) => {
  record.played++;
  record[result === 'draw' ? 'drawn' : result]++;
};

// Elo ratings. games must be oldest first: { white_id, black_id, winner }.
// Returns every player's rating and record, plus each player's own game by game history.
export function standings(games) {
  const players = new Map();
  const player = (id) => {
    if (!players.has(id)) players.set(id, { id, rating: START_RATING, peak: START_RATING, ...emptyRecord(), history: [] });
    return players.get(id);
  };
  for (const g of games) {
    const white = player(g.white_id), black = player(g.black_id);
    const expected = 1 / (1 + 10 ** ((black.rating - white.rating) / 400));
    const score = g.winner === 'white' ? 1 : g.winner === 'black' ? 0 : 0.5;
    const change = Math.round(K * (score - expected));
    for (const [me, other, color, delta] of [[white, black, 'white', change], [black, white, 'black', -change]]) {
      const result = g.winner === 'draw' ? 'draw' : g.winner === color ? 'won' : 'lost';
      me.rating += delta;
      me.peak = Math.max(me.peak, me.rating);
      count(me, result);
      me.history.push({ opponentId: other.id, color, result, reason: g.reason, change: delta, rating: me.rating, at: g.finished_at });
    }
  }
  return players;
}

function streaks(history) {
  let best = 0, run = 0;
  for (const g of history) {
    run = g.result === 'won' ? run + 1 : 0;
    best = Math.max(best, run);
  }
  const last = history.at(-1)?.result;
  let length = 0;
  while (last && history[history.length - 1 - length]?.result === last) length++;
  return { current: last ? { result: last, length } : null, best };
}

export function dashboardRoutes(app, auth, { pool }) {
  app.get('/api/dashboard', auth, async (req, res, next) => {
    try {
      const [finished, balance] = await Promise.all([
        pool.query("SELECT white_id,black_id,winner,reason,finished_at FROM games WHERE status='finished' ORDER BY finished_at, id"),
        pool.query('SELECT COALESCE(sum(amount),0)::text balance FROM ledger_entries WHERE account_id=$1', ['wallet:' + req.user]),
      ]);
      const players = standings(finished.rows);
      const me = players.get(req.user) ?? { id: req.user, rating: START_RATING, peak: START_RATING, ...emptyRecord(), history: [] };
      const table = [...players.values()].sort((a, b) => b.rating - a.rating || b.won - a.won || a.played - b.played);
      const rank = table.indexOf(me) + 1; // 0 until the first game
      const leaders = table.slice(0, 10);
      if (rank > 10) leaders.push(me);
      const recent = me.history.slice(-30);

      // Names only: other players' ids and emails never leave the server.
      const ids = [...new Set([req.user, ...leaders.map((p) => p.id), ...recent.map((g) => g.opponentId)])];
      const names = new Map((await pool.query('SELECT id,name FROM users WHERE id = ANY($1)', [ids])).rows.map((u) => [u.id, u.name]));

      const byColor = { white: emptyRecord(), black: emptyRecord() };
      const endings = {};
      for (const g of me.history) {
        count(byColor[g.color], g.result);
        endings[g.reason] = (endings[g.reason] || 0) + 1;
      }
      const { current, best } = streaks(me.history);
      res.json({
        player: { name: names.get(req.user), rating: me.rating, peak: me.peak, rank: rank || null, ranked: table.length },
        totals: { played: me.played, won: me.won, lost: me.lost, drawn: me.drawn },
        streak: current,
        bestWinStreak: best,
        byColor,
        endings: Object.entries(endings).map(([reason, total]) => ({ reason, total })).sort((a, b) => b.total - a.total),
        games: recent.map(({ opponentId, ...g }) => ({ ...g, opponent: names.get(opponentId) })),
        leaders: leaders.map((p) => ({ rank: table.indexOf(p) + 1, name: names.get(p.id), rating: p.rating, played: p.played, won: p.won, you: p === me })),
        balance: balance.rows[0].balance,
      });
    } catch (e) {
      next(e);
    }
  });
}
