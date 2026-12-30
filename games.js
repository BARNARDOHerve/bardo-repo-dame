// Online two-player games. The server owns every board and checks every move.
// Players send moves with POST and receive updates over a server-sent event stream.
import crypto from 'node:crypto';
import './public/rules.js';

const rules = globalThis.DameRules;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const SELECT = `SELECT g.*, w.name AS white_name, b.name AS black_name, g.move_deadline < clock_timestamp() AS overdue
  FROM games g LEFT JOIN users w ON w.id=g.white_id LEFT JOIN users b ON b.id=g.black_id`;
const other = (color) => (color === 'white' ? 'black' : 'white');
const isSquare = (s) => Number.isInteger(s?.r) && Number.isInteger(s?.c) && s.r >= 0 && s.r < rules.SIZE && s.c >= 0 && s.c < rules.SIZE;

export function onlineGames({ pool, tx, fail, uuid, turnSeconds }) {
  const watchers = new Map(); // game id -> open streams
  const lastSeen = new Map(); // players who ask for updates because their network blocks streams
  const isWatching = (gameId, userId) => [...(watchers.get(gameId) || [])].some((w) => w.userId === userId)
    || Date.now() - (lastSeen.get(`${gameId} ${userId}`) ?? 0) < 10000;
  const playerIds = (g) => [g.host_id, g.white_id, g.black_id];

  const load = async (id, c = pool, lock = false) => (await c.query(`${SELECT} WHERE g.id=$1${lock ? ' FOR UPDATE OF g' : ''}`, [id])).rows[0];
  // One lock for everything that pairs players, so nobody ends up in two games.
  const lobbyLock = (c) => c.query("SELECT pg_advisory_xact_lock(hashtext('dame-lobby'))");
  const openGame = async (c, userId) =>
    (await c.query("SELECT id,kind,status FROM games WHERE status IN ('waiting','active') AND $1 IN (host_id,white_id,black_id) ORDER BY created_at DESC LIMIT 1", [userId])).rows[0];

  function view(g, userId) {
    const color = g.white_id === userId ? 'white' : g.black_id === userId ? 'black' : null;
    const playing = g.status === 'active';
    const opponent = color === 'white' ? g.black_id : g.white_id;
    return {
      id: g.id, kind: g.kind, status: g.status, code: g.code, yourColor: color,
      players: { white: g.white_name, black: g.black_name },
      board: g.state.board, turn: g.state.turn, chain: g.state.chain, taken: g.state.taken,
      legalMoves: playing && color === g.state.turn ? rules.legalMoves(g.state) : [],
      winner: g.winner, reason: g.reason, version: g.version,
      // Offers change drawSeq, not version, so they never make the opponent's move look out of date.
      drawOffer: playing ? g.draw_offer : null, drawSeq: g.draw_seq,
      canOfferDraw: playing && !!color && !g.draw_offer && !g[`${color}_offered`],
      deadline: g.move_deadline, serverTime: new Date(),
      opponentOnline: playing && isWatching(g.id, opponent),
    };
  }

  async function publish(id) {
    const set = watchers.get(id);
    if (!set?.size) return;
    const g = await load(id);
    for (const w of set) w.res.write(`data: ${JSON.stringify(view(g, w.userId))}\n\n`);
  }

  const finish = (c, id, winner, reason) =>
    c.query("UPDATE games SET status='finished', winner=$2, reason=$3, move_deadline=NULL, finished_at=now(), version=version+1 WHERE id=$1", [id, winner, reason]);

  // The player to move loses once their time is up. Call with the row locked.
  async function expire(c, g) {
    if (g?.status !== 'active' || !g.overdue) return false;
    await finish(c, g.id, other(g.state.turn), 'timeout');
    return true;
  }

  async function expireIfOverdue(id) {
    if (await tx(async (c) => expire(c, await load(id, c, true)))) await publish(id);
  }

  async function sweep() {
    for (const [key, at] of lastSeen) if (Date.now() - at > 60000) lastSeen.delete(key);
    const late = await pool.query("SELECT id FROM games WHERE status='active' AND move_deadline < now()");
    for (const { id } of late.rows) await expireIfOverdue(id);
    const stale = await pool.query("UPDATE games SET status='cancelled', reason='expired', version=version+1 WHERE status='waiting' AND created_at < now() - interval '10 minutes' RETURNING id");
    for (const { id } of stale.rows) await publish(id);
  }

  async function start(c, g, guestId) {
    const [white, black] = crypto.randomInt(2) ? [g.host_id, guestId] : [guestId, g.host_id];
    await c.query(
      "UPDATE games SET status='active', white_id=$2, black_id=$3, move_deadline=now()+make_interval(secs => $4), version=version+1 WHERE id=$1",
      [g.id, white, black, turnSeconds],
    );
  }

  const insert = async (c, kind, userId) => {
    const code = kind === 'invite' ? Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('') : null;
    const made = await c.query("INSERT INTO games(kind,code,host_id,status,state) VALUES($1,$2,$3,'waiting',$4) RETURNING id", [kind, code, userId, rules.newGame()]);
    return made.rows[0].id;
  };

  const cancelWaiting = (c, id) => c.query("UPDATE games SET status='cancelled', version=version+1 WHERE id=$1 AND status='waiting'", [id]);

  function routes(app, auth) {
    const handle = (fn) => async (req, res, next) => {
      try { await fn(req, res); } catch (e) { next(e); }
    };
    // Loads the game named in the URL, for its own players only.
    const own = (fn) => handle(async (req, res) => {
      const g = uuid(req.params.id) ? await load(req.params.id) : null;
      if (!g || !playerIds(g).includes(req.user)) return fail(res, 404, 'Game not found');
      await fn(req, res, g);
    });
    const send = async (res, id, userId) => res.json({ game: view(await load(id), userId) });

    app.post('/api/games', auth, handle(async (req, res) => {
      const { kind } = req.body ?? {};
      if (!['quick', 'invite'].includes(kind)) return fail(res, 400, 'Choose quick or invite');
      const current = await tx((c) => openGame(c, req.user));
      if (current?.status === 'active') await expireIfOverdue(current.id);
      const changed = [];
      const id = await tx(async (c) => {
        await lobbyLock(c);
        const mine = await openGame(c, req.user);
        if (mine && (mine.status === 'active' || mine.kind === kind)) return mine.id;
        if (mine) { await cancelWaiting(c, mine.id); changed.push(mine.id); }
        if (kind === 'quick') {
          const open = await c.query(
            "SELECT id,host_id, created_at > now() - interval '10 seconds' AS fresh FROM games WHERE status='waiting' AND kind='quick' AND host_id<>$1 ORDER BY created_at FOR UPDATE",
            [req.user],
          );
          for (const g of open.rows) {
            // Skip hosts who have closed the page.
            if (!g.fresh && !isWatching(g.id, g.host_id)) { await cancelWaiting(c, g.id); continue; }
            await start(c, g, req.user);
            changed.push(g.id);
            return g.id;
          }
        }
        return insert(c, kind, req.user);
      });
      for (const gameId of changed) await publish(gameId);
      await send(res, id, req.user);
    }));

    app.post('/api/games/join', auth, handle(async (req, res) => {
      const code = String(req.body?.code ?? '').trim().toUpperCase();
      const result = await tx(async (c) => {
        await lobbyLock(c);
        const g = (await c.query("SELECT id,host_id FROM games WHERE code=$1 AND status='waiting' FOR UPDATE", [code])).rows[0];
        if (!g) return { error: [404, 'No open game has that code'] };
        if (g.host_id === req.user) return { error: [400, 'That is your own code. Send it to your friend.'] };
        const mine = await openGame(c, req.user);
        if (mine?.status === 'active') return { error: [409, 'Finish your current game first'] };
        if (mine) await cancelWaiting(c, mine.id);
        await start(c, g, req.user);
        return { id: g.id, cancelled: mine?.id };
      });
      if (result.error) return fail(res, ...result.error);
      if (result.cancelled) await publish(result.cancelled);
      await publish(result.id);
      await send(res, result.id, req.user);
    }));

    app.get('/api/games/current', auth, handle(async (req, res) => {
      const current = await tx((c) => openGame(c, req.user));
      if (!current) return res.json({ game: null });
      await expireIfOverdue(current.id);
      await send(res, current.id, req.user);
    }));

    app.get('/api/games', auth, handle(async (req, res) => {
      const found = await pool.query(`${SELECT} WHERE g.status='finished' AND $1 IN (g.white_id,g.black_id) ORDER BY g.finished_at DESC LIMIT 10`, [req.user]);
      res.json({
        games: found.rows.map((g) => {
          const color = g.white_id === req.user ? 'white' : 'black';
          return {
            id: g.id,
            opponent: color === 'white' ? g.black_name : g.white_name,
            result: g.winner === 'draw' ? 'draw' : g.winner === color ? 'won' : 'lost',
            reason: g.reason,
            finishedAt: g.finished_at,
          };
        }),
      });
    }));

    app.get('/api/games/:id', auth, own(async (req, res, g) => {
      lastSeen.set(`${g.id} ${req.user}`, Date.now());
      await expireIfOverdue(g.id);
      const now = view(await load(g.id), req.user);
      // A player who already has this board gets a few bytes back, not the whole board again.
      if (req.query.have === `${now.version}.${now.drawSeq}`) return res.json({ unchanged: true, opponentOnline: now.opponentOnline, serverTime: now.serverTime });
      res.json({ game: now });
    }));

    app.post('/api/games/:id/moves', auth, own(async (req, res, { id }) => {
      const { from, to, version } = req.body ?? {};
      if (!isSquare(from) || !isSquare(to) || !Number.isInteger(version)) return fail(res, 400, 'Invalid move');
      const outcome = await tx(async (c) => {
        const g = await load(id, c, true);
        if (await expire(c, g)) return { error: [409, 'Time ran out'], changed: true };
        if (g.status !== 'active') return { error: [409, 'The game is not in progress'] };
        if (g.version !== version) return { error: [409, 'The board has changed. Try again.'] };
        const color = g.white_id === req.user ? 'white' : 'black';
        if (g.state.turn !== color) return { error: [409, 'It is not your turn'] };
        const move = rules.legalMoves(g.state).find((m) => m.from.r === from.r && m.from.c === from.c && m.r === to.r && m.c === to.c);
        const next = move && rules.applyMove(g.state, from, to);
        if (!next) return { error: [400, 'That move is not allowed'] };
        // The clock restarts when the turn passes, not between the jumps of one capture.
        await c.query(
          // Moving instead of answering turns the opponent's offer down.
          `UPDATE games SET state=$2, version=version+1, move_deadline=CASE WHEN $3 THEN now()+make_interval(secs => $4) ELSE move_deadline END,
             draw_offer=CASE WHEN draw_offer=$5 THEN draw_offer END,
             white_offered=white_offered AND NOT ($3 AND $5='white'), black_offered=black_offered AND NOT ($3 AND $5='black') WHERE id=$1`,
          [id, next, next.turn !== g.state.turn, turnSeconds, color],
        );
        await c.query(
          'INSERT INTO game_moves(game_id,ply,player_id,from_square,to_square,captured_square) VALUES($1,$2,$3,$4,$5,$6)',
          [id, g.version + 1, req.user, rules.squareNumber(from.r, from.c), rules.squareNumber(to.r, to.c), move.cap ? rules.squareNumber(move.cap.r, move.cap.c) : null],
        );
        if (next.result) await finish(c, id, next.result.winner, next.result.reason);
        return { changed: true };
      });
      if (outcome.changed) await publish(id);
      if (outcome.error) return fail(res, ...outcome.error);
      await send(res, id, req.user);
    }));

    app.post('/api/games/:id/resign', auth, own(async (req, res, { id }) => {
      const done = await tx(async (c) => {
        const g = await load(id, c, true);
        if (await expire(c, g)) return true;
        if (g.status !== 'active') return false;
        await finish(c, id, other(g.white_id === req.user ? 'white' : 'black'), 'resigned');
        return true;
      });
      if (!done) return fail(res, 409, 'The game is not in progress');
      await publish(id);
      await send(res, id, req.user);
    }));

    // A draw needs both players: one offers, the other accepts or declines.
    app.post('/api/games/:id/draw', auth, own(async (req, res, { id }) => {
      const { action } = req.body ?? {};
      if (!['offer', 'accept', 'decline'].includes(action)) return fail(res, 400, 'Choose offer, accept or decline');
      const outcome = await tx(async (c) => {
        const g = await load(id, c, true);
        if (await expire(c, g)) return { error: [409, 'Time ran out'], changed: true };
        if (g.status !== 'active') return { error: [409, 'The game is not in progress'] };
        const color = g.white_id === req.user ? 'white' : 'black';
        const offered = g.draw_offer === other(color);
        if (action !== 'offer' && !offered) return { error: [409, 'There is no draw offer to answer'] };
        if (action === 'decline') {
          await c.query('UPDATE games SET draw_offer=NULL, draw_seq=draw_seq+1 WHERE id=$1', [id]);
        } else if (offered) { // accepting, or both players offering
          await finish(c, id, 'draw', 'agreed');
        } else {
          if (g.draw_offer) return { error: [409, 'You have already offered a draw'] };
          if (g[`${color}_offered`]) return { error: [409, 'You can offer a draw again after your next move'] };
          await c.query(`UPDATE games SET draw_offer=$2, ${color}_offered=true, draw_seq=draw_seq+1 WHERE id=$1`, [id, color]);
        }
        return { changed: true };
      });
      if (outcome.changed) await publish(id);
      if (outcome.error) return fail(res, ...outcome.error);
      await send(res, id, req.user);
    }));

    app.post('/api/games/:id/cancel', auth, own(async (req, res, { id }) => {
      const done = await tx(async (c) => { await lobbyLock(c); return (await cancelWaiting(c, id)).rowCount; });
      if (!done) return fail(res, 409, 'Only a game still waiting for an opponent can be cancelled');
      await publish(id);
      await send(res, id, req.user);
    }));

    app.get('/api/games/:id/events', auth, own(async (req, res, { id }) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
      const watcher = { userId: req.user, res };
      if (!watchers.has(id)) watchers.set(id, new Set());
      watchers.get(id).add(watcher);
      const beat = setInterval(() => res.write(': keep-alive\n\n'), 10000);
      const report = (e) => console.error('Could not update a game stream', e);
      res.on('close', () => {
        clearInterval(beat);
        watchers.get(id)?.delete(watcher);
        if (!watchers.get(id)?.size) watchers.delete(id);
        else publish(id).catch(report); // tells the opponent we left
      });
      await publish(id); // current state for this player, and "opponent is here" for the other
    }));
  }

  const startClock = () => setInterval(() => sweep().catch((e) => console.error('Turn timer failed', e)), 1000).unref();

  return { routes, startClock };
}
