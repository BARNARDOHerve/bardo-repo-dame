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
      me.history.push({ id: g.id, opponentId: other.id, color, result, reason: g.reason, change: delta, rating: me.rating, at: g.finished_at });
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

const byRating = (a, b) => b.rating - a.rating || b.won - a.won || a.played - b.played;

// Ratings are worked out afresh from the finished games, so every screen agrees.
async function ratings(pool) {
  const finished = await pool.query("SELECT id,white_id,black_id,winner,reason,finished_at FROM games WHERE status='finished' ORDER BY finished_at, id");
  const players = standings(finished.rows);
  const table = [...players.values()].sort(byRating);
  return {
    table,
    of: (id) => players.get(id) ?? { id, rating: START_RATING, peak: START_RATING, ...emptyRecord(), history: [] },
    rankOf: (id) => table.indexOf(players.get(id)) + 1 || null, // no rank before the first game
  };
}

// The ten best, and the player asking if they are further down.
function topPlayers(all, userId) {
  const leaders = all.table.slice(0, 10);
  if (all.rankOf(userId) > 10) leaders.push(all.of(userId));
  return leaders;
}

// Names only: other players' ids and emails never leave the server.
const namesOf = async (pool, ids) =>
  new Map((await pool.query('SELECT id,name FROM users WHERE id = ANY($1)', [[...new Set(ids)]])).rows.map((u) => [u.id, u.name]));
const playerLine = (all, p, name, userId) => ({ rank: all.rankOf(p.id), name, rating: p.rating, played: p.played, won: p.won, you: p.id === userId });
const gameLine = ({ id, opponentId, ...g }, names) => ({ ...g, opponent: names.get(opponentId) });

export function dashboardRoutes(app, auth, { pool }) {
  const get = (path, fn) => app.get(path, auth, async (req, res, next) => {
    try { res.json(await fn(req)); } catch (e) { next(e); }
  });

  // Home: everything at once.
  get('/api/dashboard', async (req) => {
    const [all, balance] = await Promise.all([
      ratings(pool),
      pool.query('SELECT COALESCE(sum(amount),0)::text balance FROM ledger_entries WHERE account_id=$1', ['wallet:' + req.user]),
    ]);
    const me = all.of(req.user);
    const leaders = topPlayers(all, req.user);
    const recent = me.history.slice(-30);
    const names = await namesOf(pool, [req.user, ...leaders.map((p) => p.id), ...recent.map((g) => g.opponentId)]);

    const byColor = { white: emptyRecord(), black: emptyRecord() };
    const endings = {};
    for (const g of me.history) {
      count(byColor[g.color], g.result);
      endings[g.reason] = (endings[g.reason] || 0) + 1;
    }
    const { current, best } = streaks(me.history);
    return {
      player: { name: names.get(req.user), rating: me.rating, peak: me.peak, rank: all.rankOf(req.user), ranked: all.table.length },
      totals: { played: me.played, won: me.won, lost: me.lost, drawn: me.drawn },
      streak: current,
      bestWinStreak: best,
      byColor,
      endings: Object.entries(endings).map(([reason, total]) => ({ reason, total })).sort((a, b) => b.total - a.total),
      games: recent.map((g) => gameLine(g, names)),
      leaders: leaders.map((p) => playerLine(all, p, names.get(p.id), req.user)),
      balance: balance.rows[0].balance,
    };
  });

  // My games: the last 50, newest first.
  get('/api/games', async (req) => {
    const recent = (await ratings(pool)).of(req.user).history.slice(-50).reverse();
    const names = await namesOf(pool, recent.map((g) => g.opponentId));
    return { games: recent.map(({ at, ...g }) => ({ id: g.id, ...gameLine(g, names), finishedAt: at })) };
  });

  // Top players.
  get('/api/leaderboard', async (req) => {
    const all = await ratings(pool);
    const leaders = topPlayers(all, req.user);
    const names = await namesOf(pool, leaders.map((p) => p.id));
    return { ranked: all.table.length, leaders: leaders.map((p) => playerLine(all, p, names.get(p.id), req.user)) };
  });

  // Rating: where the player stands, and how they got there.
  get('/api/rating', async (req) => {
    const all = await ratings(pool);
    const me = all.of(req.user);
    const recent = me.history.slice(-30);
    const names = await namesOf(pool, recent.map((g) => g.opponentId));
    return {
      player: { rating: me.rating, peak: me.peak, rank: all.rankOf(req.user), ranked: all.table.length },
      games: recent.map((g) => gameLine(g, names)),
    };
  });

  // Search players by any part of their name. Nothing typed finds nobody.
  get('/api/players', async (req) => {
    const q = String(req.query.q ?? '').trim().slice(0, 80);
    if (!q) return { players: [] };
    const [found, all] = await Promise.all([
      // % and _ mean themselves here, not "anything".
      pool.query('SELECT id,name FROM users WHERE name ILIKE $1 ORDER BY lower(name), id LIMIT 20', ['%' + q.replace(/[\\%_]/g, '\\$&') + '%']),
      ratings(pool),
    ]);
    return { players: found.rows.map((u) => playerLine(all, all.of(u.id), u.name, req.user)) };
  });

  // Profile: the player's own details.
  get('/api/profile', async (req) => {
    const { rows: [u] } = await pool.query('SELECT name,email,created_at FROM users WHERE id=$1', [req.user]);
    return { name: u.name, email: u.email, memberSince: u.created_at };
  });
}
