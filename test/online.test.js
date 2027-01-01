// Plays online games through the running server. Needs the local database: npm run db:start
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../public/rules.js';

const rules = globalThis.DameRules;
const root = fileURLToPath(new URL('..', import.meta.url));
const ADMIN_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const TEST_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/dame_test_online';
let server, base, db, players, output = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function call(token, path, body) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, game: data.game, body: data };
}

async function register(name) {
  const res = await call(null, '/api/register', { name, email: `${name.toLowerCase()}@example.test`, password: crypto.randomBytes(12).toString('hex') });
  assert.equal(res.status, 201);
  return { name, token: res.body.token };
}

const quick = (p) => call(p.token, '/api/games', { kind: 'quick' });
const invite = (p) => call(p.token, '/api/games', { kind: 'invite' });
const get = async (p, id) => (await call(p.token, '/api/games/' + id)).game;
const move = (p, game, m, version = game.version) =>
  call(p.token, `/api/games/${game.id}/moves`, { from: m.from, to: { r: m.r, c: m.c }, version });

// Pairs two players and returns who got which colour.
async function match(a, b) {
  await quick(a);
  const { game } = await quick(b);
  assert.equal(game.status, 'active');
  const view = await get(a, game.id);
  assert.ok(['white', 'black'].includes(view.yourColor));
  const [white, black] = view.yourColor === 'white' ? [a, b] : [b, a];
  return { id: game.id, white, black };
}

// Official square numbers 1-50.
const at = (number) => {
  const r = Math.floor((number - 1) / 5);
  return { r, c: ((number - 1) % 5) * 2 + (r % 2 ? 0 : 1) };
};

// Replaces the position of a running game.
async function setPosition(id, turn, pieces) {
  const board = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (const [color, number] of pieces) board[at(number).r][at(number).c] = { color, king: false };
  await db.query('UPDATE games SET state=$2 WHERE id=$1', [id, rules.createState(board, turn)]);
}

before(async () => {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS dame_test_online WITH (FORCE)');
  await admin.query('CREATE DATABASE dame_test_online');
  await admin.end();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATABASE_URL: TEST_URL, PAYMENT_MODE: 'mock', IREMBOPAY_MODE: 'off', DAME_TURN_SECONDS: '60' },
  });
  server.stdout.on('data', (d) => { output += d; });
  server.stderr.on('data', (d) => { output += d; });
  for (let i = 0; ; i++) {
    if ((await fetch(base + '/api/health').catch(() => null))?.ok) break;
    if (i > 300) assert.fail('server did not start:\n' + output);
    await sleep(100);
  }
  db = new pg.Client({ connectionString: TEST_URL });
  await db.connect();
  players = [];
  for (const name of ['Aline', 'Bosco', 'Chantal', 'Diane', 'Eric', 'Fabrice']) players.push(await register(name));
});

beforeEach(async () => {
  await db.query("UPDATE games SET status='cancelled' WHERE status IN ('waiting','active')");
});

after(async () => {
  await db?.end();
  server?.kill();
});

test('quick match pairs two players with opposite colours', async () => {
  const [a, b] = players;
  const waiting = await quick(a);
  assert.equal(waiting.game.status, 'waiting');
  assert.equal((await quick(a)).game.id, waiting.game.id, 'asking twice does not open a second game');
  const { id, white, black } = await match(a, b);
  assert.equal(id, waiting.game.id);
  const [r, k] = [await get(white, id), await get(black, id)];
  assert.deepEqual([r.yourColor, k.yourColor], ['white', 'black']);
  assert.deepEqual(r.board, k.board);
  assert.equal(r.board.length, 10);
  assert.equal(r.legalMoves.length, 9);
  assert.equal(k.legalMoves.length, 0, 'only the player to move is told what is possible');
});

test('the server refuses cheating', async () => {
  const [a, b, outsider] = players;
  const { id, white, black } = await match(a, b);
  const game = await get(white, id);
  const [first] = game.legalMoves;
  assert.equal((await move(black, game, first)).status, 409, 'not your turn');
  assert.equal((await move(white, game, { from: { r: 6, c: 1 }, r: 4, c: 1 })).status, 400, 'illegal move');
  assert.equal((await move(white, game, { from: { r: 3, c: 0 }, r: 4, c: 1 })).status, 400, "the opponent's piece");
  assert.equal((await move(white, game, { from: { r: 10, c: 0 }, r: 5, c: 0 })).status, 400, 'off the board');
  assert.equal((await move(outsider, game, first)).status, 404);
  assert.equal((await call(outsider.token, '/api/games/' + id)).status, 404);
  assert.equal((await call(null, '/api/games/' + id)).status, 401);
  assert.equal((await move(white, game, first)).status, 200);
  assert.equal((await move(white, game, first)).status, 409, 'the same request again');
});

test('a multi-jump keeps the turn, and the last capture ends the game', async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  await setPosition(id, 'white', [['white', 28], ['black', 23], ['black', 13]]);
  let game = await get(white, id);
  assert.equal(game.legalMoves.length, 1, 'the capture is compulsory');
  game = (await move(white, game, game.legalMoves[0])).game;
  assert.equal(game.turn, 'white');
  assert.deepEqual(game.chain, at(19));
  assert.deepEqual(game.taken, [at(23)]);
  assert.equal(game.status, 'active');
  game = (await move(white, game, game.legalMoves[0])).game;
  assert.deepEqual([game.status, game.winner, game.reason], ['finished', 'white', 'captured']);
  const [won] = (await call(white.token, '/api/games')).body.games;
  const [lost] = (await call(black.token, '/api/games')).body.games;
  assert.deepEqual([won.result, won.opponent], ['won', black.name]);
  assert.deepEqual([lost.result, lost.opponent], ['lost', white.name]);
  const { rows } = await db.query('SELECT ply,captured_square FROM game_moves WHERE game_id=$1 ORDER BY ply', [id]);
  assert.deepEqual(rows.map((r) => r.captured_square), [23, 13]);
});

test('a whole game can be played to the end', async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  let game = await get(white, id), moves = 0;
  while (game.status === 'active') {
    const player = game.turn === 'white' ? white : black;
    game = await get(player, id);
    const res = await move(player, game, game.legalMoves[crypto.randomInt(game.legalMoves.length)]);
    assert.equal(res.status, 200, res.body.error);
    game = res.game;
    assert.ok(++moves < 5000);
  }
  assert.ok(['white', 'black', 'draw'].includes(game.winner));
  const { rows } = await db.query('SELECT count(*)::int AS n FROM game_moves WHERE game_id=$1', [id]);
  assert.equal(rows[0].n, moves);
});

test('invite codes', async () => {
  const [a, b, c] = players;
  const { game } = await invite(a);
  assert.match(game.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal((await quick(c)).game.status, 'waiting', 'quick match does not take an invite game');
  assert.equal((await call(a.token, '/api/games/join', { code: game.code })).status, 400, 'own code');
  assert.equal((await call(b.token, '/api/games/join', { code: 'ZZZZZZ' })).status, 404);
  const joined = await call(b.token, '/api/games/join', { code: ` ${game.code.toLowerCase()} ` });
  assert.equal(joined.game.status, 'active');
  assert.equal(joined.game.id, game.id);
  assert.equal((await call(c.token, '/api/games/join', { code: game.code })).status, 404, 'no third player');
  assert.equal((await call(b.token, '/api/games/current')).game.id, game.id);
});

test('resign and cancel', async () => {
  const [a, b] = players;
  const { game: waiting } = await quick(a);
  assert.equal((await call(a.token, `/api/games/${waiting.id}/cancel`, {})).game.status, 'cancelled');
  assert.equal((await call(a.token, '/api/games/current')).game, null);
  const { id, white, black } = await match(a, b);
  assert.equal((await call(white.token, `/api/games/${id}/cancel`, {})).status, 409);
  const done = (await call(white.token, `/api/games/${id}/resign`, {})).game;
  assert.deepEqual([done.winner, done.reason], ['black', 'resigned']);
  assert.equal((await call(black.token, `/api/games/${id}/resign`, {})).status, 409);
});

const draw = (p, id, action) => call(p.token, `/api/games/${id}/draw`, { action });

test('a draw needs one player to offer and the other to accept', async () => {
  const [a, b, outsider] = players;
  const { id, white, black } = await match(a, b);
  const before = await get(white, id);
  assert.equal((await draw(black, id, 'accept')).status, 409, 'nothing to accept yet');
  const offered = (await draw(black, id, 'offer')).game;
  assert.deepEqual([offered.status, offered.drawOffer, offered.canOfferDraw, offered.version], ['active', 'black', false, before.version]);
  assert.equal((await get(white, id)).drawOffer, 'black');
  assert.equal((await draw(black, id, 'offer')).status, 409, 'one offer at a time');
  assert.equal((await draw(black, id, 'accept')).status, 409, 'nobody accepts their own offer');
  assert.equal((await draw(black, id, 'decline')).status, 409);
  assert.equal((await draw(outsider, id, 'accept')).status, 404);
  assert.equal((await draw(white, id, 'maybe')).status, 400);
  const done = (await draw(white, id, 'accept')).game;
  assert.deepEqual([done.status, done.winner, done.reason, done.drawOffer], ['finished', 'draw', 'agreed', null]);
  for (const p of [white, black]) {
    const [latest] = (await call(p.token, '/api/games')).body.games;
    assert.deepEqual([latest.result, latest.reason], ['draw', 'agreed']);
  }
  assert.equal((await draw(white, id, 'offer')).status, 409, 'the game is over');
});

test('a declined or unanswered offer lapses, and offering again takes a move', async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  const start = await get(white, id);
  await draw(black, id, 'offer');
  // The offer arrived while White was choosing: the move made from the older view still counts.
  const moved = await move(white, start, start.legalMoves[0]);
  assert.equal(moved.status, 200);
  assert.equal(moved.game.drawOffer, null, 'moving turns it down');
  assert.equal((await draw(white, id, 'accept')).status, 409);
  assert.equal((await draw(black, id, 'offer')).status, 409, 'Black has not moved since offering');
  const reply = await get(black, id);
  assert.equal(reply.canOfferDraw, false);
  const after = (await move(black, reply, reply.legalMoves[0])).game;
  assert.equal(after.canOfferDraw, true);
  assert.equal((await draw(black, id, 'offer')).status, 200);
  const declined = (await draw(white, id, 'decline')).game;
  assert.deepEqual([declined.status, declined.drawOffer], ['active', null]);
  assert.equal((await draw(black, id, 'offer')).status, 409);
});

test('an offer stays open while the player who made it moves', async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  await draw(white, id, 'offer');
  const game = await get(white, id);
  const moved = (await move(white, game, game.legalMoves[0])).game;
  assert.equal(moved.drawOffer, 'white');
  assert.equal((await draw(black, id, 'offer')).game.reason, 'agreed', 'offering back accepts');
});

test('the dashboard shows a player only their own record, and names without private details', async () => {
  assert.equal((await call(null, '/api/dashboard')).status, 401);
  const [gatera, hirwa] = [await register('Gatera'), await register('Hirwa')];
  const fresh = (await call(gatera.token, '/api/dashboard')).body;
  assert.deepEqual([fresh.player.rating, fresh.player.rank, fresh.totals.played, fresh.games.length, fresh.streak], [1200, null, 0, 0, null]);

  const first = await match(gatera, hirwa);
  await call((first.white === gatera ? first.black : first.white).token, `/api/games/${first.id}/resign`, {});
  const second = await match(gatera, hirwa);
  await draw(second.white, second.id, 'offer');
  await draw(second.black, second.id, 'accept');

  const mine = (await call(gatera.token, '/api/dashboard')).body;
  assert.deepEqual(mine.totals, { played: 2, won: 1, lost: 0, drawn: 1 });
  assert.deepEqual([mine.bestWinStreak, mine.streak], [1, { result: 'draw', length: 1 }]);
  assert.deepEqual(mine.games.map((g) => [g.opponent, g.result, g.reason]), [['Hirwa', 'won', 'resigned'], ['Hirwa', 'draw', 'agreed']]);
  assert.equal(mine.games.at(-1).rating, mine.player.rating);
  assert.equal(mine.byColor.white.played + mine.byColor.black.played, 2);
  assert.ok(mine.player.rating > 1200 && mine.player.rank >= 1);
  assert.equal(mine.leaders.filter((p) => p.you).length, 1);
  assert.doesNotMatch(JSON.stringify(mine), /@|[0-9a-f]{8}-[0-9a-f]{4}-/, 'no email addresses or ids');
});

test('each menu screen has its own API, showing only what the player may see', async () => {
  for (const path of ['/api/games', '/api/leaderboard', '/api/rating', '/api/players?q=a', '/api/profile']) {
    assert.equal((await call(null, path)).status, 401, path);
  }
  const [kalisa, mutoni] = [await register('Kalisa'), await register('Mutoni')];
  const first = await match(kalisa, mutoni);
  await call((first.white === kalisa ? first.black : first.white).token, `/api/games/${first.id}/resign`, {});
  const second = await match(kalisa, mutoni);
  await draw(second.white, second.id, 'offer');
  await draw(second.black, second.id, 'accept');
  const get = async (path) => (await call(kalisa.token, path)).body;

  const { games } = await get('/api/games');
  assert.deepEqual(games.map((g) => [g.id, g.opponent, g.result]), [[second.id, 'Mutoni', 'draw'], [first.id, 'Mutoni', 'won']], 'newest first');
  assert.deepEqual(games.map((g) => g.color), [second, first].map((m) => (m.white === kalisa ? 'white' : 'black')));
  assert.equal(games[1].rating, 1200 + games[1].change);

  const rating = await get('/api/rating');
  assert.deepEqual(rating.games.map((g) => g.result), ['won', 'draw'], 'oldest first, for the chart');
  assert.equal(rating.player.rating, games[0].rating);
  assert.ok(rating.player.peak >= rating.player.rating && rating.player.rank >= 1);

  const top = await get('/api/leaderboard');
  assert.equal(top.leaders.filter((p) => p.you).length, 1);
  assert.equal(top.leaders.find((p) => p.you).rank, rating.player.rank, 'every screen agrees');

  const found = (await get('/api/players?q=UTON')).players;
  assert.deepEqual(found.map((p) => [p.name, p.played, p.you]), [['Mutoni', 2, false]]);
  for (const q of ['', '%25', '_', 'nobody-by-this-name']) {
    assert.deepEqual((await get('/api/players?q=' + q)).players, [], `"${q}" finds nobody`);
  }
  await register('Umutoni');
  const newcomer = (await get('/api/players?q=Umu')).players[0];
  assert.deepEqual([newcomer.rating, newcomer.played, newcomer.rank], [1200, 0, null]);

  assert.doesNotMatch(JSON.stringify([games, rating, top, found]), /@/, "nobody else's email");
  const me = await get('/api/profile');
  assert.deepEqual([me.name, me.email], ['Kalisa', 'kalisa@example.test']);
  assert.ok(Date.parse(me.memberSince));
});

test('asking about a board the player already has returns only a few bytes', async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  const game = await get(white, id);
  const poll = (p, have) => call(p.token, `/api/games/${id}?have=${have}`);
  const same = await poll(white, `${game.version}.${game.drawSeq}`);
  assert.equal(same.body.unchanged, true);
  assert.equal(same.game, undefined);
  assert.ok(JSON.stringify(same.body).length < 100);
  await draw(black, id, 'offer');
  assert.equal((await poll(white, `${game.version}.${game.drawSeq}`)).game.drawOffer, 'black', 'an offer counts as a change');
  await move(white, game, game.legalMoves[0]);
  assert.ok((await poll(black, `${game.version}.${game.drawSeq}`)).game, 'so does a move');
});

test('the player who runs out of time loses', async () => {
  const [a, b] = players;
  const first = await match(a, b);
  const game = await get(first.white, first.id);
  await db.query("UPDATE games SET move_deadline=now()-interval '1 second' WHERE id=$1", [first.id]);
  assert.equal((await move(first.white, game, game.legalMoves[0])).status, 409, 'too late');
  const over = await get(first.black, first.id);
  assert.deepEqual([over.status, over.winner, over.reason], ['finished', 'black', 'timeout']);

  const second = await match(a, b);
  await db.query("UPDATE games SET move_deadline=now()-interval '1 second' WHERE id=$1", [second.id]);
  await sleep(1800); // nobody asks: the server's own timer must end it
  const { rows } = await db.query('SELECT status,reason FROM games WHERE id=$1', [second.id]);
  assert.deepEqual(rows[0], { status: 'finished', reason: 'timeout' });
});

test("the opponent's move arrives on the live stream", async () => {
  const [a, b] = players;
  const { id, white, black } = await match(a, b);
  const controller = new AbortController();
  const stream = await fetch(`${base}/api/games/${id}/events`, { headers: { Authorization: 'Bearer ' + black.token }, signal: controller.signal });
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  async function nextView(wanted) {
    for (;;) {
      const at = buffer.indexOf('\n\n');
      if (at >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        if (block.startsWith('data: ')) { const view = JSON.parse(block.slice(6)); if (wanted(view)) return view; }
        continue;
      }
      const { value, done } = await reader.read();
      assert.ok(!done, 'stream closed');
      buffer += decoder.decode(value, { stream: true });
    }
  }
  const before = await nextView(() => true);
  assert.equal((await get(white, id)).opponentOnline, true);
  const game = await get(white, id);
  await move(white, game, game.legalMoves[0]);
  const after = await nextView((v) => v.version > before.version);
  assert.equal(after.turn, 'black');
  assert.ok(after.legalMoves.length > 0);
  controller.abort();
});

test('a waiting player who has left is not matched', async () => {
  const [a, b] = players;
  const { game } = await quick(a);
  await db.query("UPDATE games SET created_at=now()-interval '1 minute' WHERE id=$1", [game.id]);
  const mine = (await quick(b)).game;
  assert.equal(mine.status, 'waiting');
  assert.notEqual(mine.id, game.id);
});

test('six players asking at once make three separate games', async () => {
  await Promise.all(players.map(quick));
  const games = await Promise.all(players.map(async (p) => (await call(p.token, '/api/games/current')).game));
  assert.ok(games.every((g) => g.status === 'active'));
  assert.equal(new Set(games.map((g) => g.id)).size, 3);
});

test('a player whose network blocks live streams still counts as present', async () => {
  const [a, b] = players;
  const { game } = await quick(a);
  await db.query("UPDATE games SET created_at=now()-interval '1 minute' WHERE id=$1", [game.id]);
  await get(a, game.id); // the page asks again instead of streaming
  assert.equal((await quick(b)).game.id, game.id);
});

test('pages are sent with protective headers', async () => {
  const res = await fetch(base + '/');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.doesNotMatch(await res.text(), /<script>|\son\w+=/, 'inline scripts would be blocked');
});

test('repeated wrong passwords are stopped', async () => {
  const attempt = () => call(null, '/api/login', { email: 'aline@example.test', password: 'wrong-password' });
  for (let i = 0; i < 10; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test('a player is told when nobody joined their game', async () => {
  const [a] = players;
  const { game } = await quick(a);
  await db.query("UPDATE games SET created_at=now()-interval '11 minutes' WHERE id=$1", [game.id]);
  await sleep(1800); // the server's own timer
  const over = await get(a, game.id);
  assert.deepEqual([over.status, over.reason], ['cancelled', 'expired']);
});

test('requests that cannot be served get a clear answer', async () => {
  const send = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const broken = await send('/api/login', '{"email":');
  assert.deepEqual([broken.status, await broken.json()], [400, { error: 'Invalid request' }]);
  assert.equal((await send('/api/login', JSON.stringify({ email: 'x'.repeat(20000) }))).status, 413);
  const missing = await fetch(base + '/api/nothing');
  assert.deepEqual([missing.status, await missing.json()], [404, { error: 'Not found' }]);
  const short = await call(null, '/api/register', { name: 'Gasana', email: 'gasana@example.test', password: 'short' });
  assert.deepEqual([short.status, short.body.error], [400, 'Use a password of at least 10 characters.']);
});

test('the server keeps running when the database drops its connections', async () => {
  await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='dame_test_online' AND pid<>pg_backend_pid()");
  await sleep(1500);
  assert.equal(server.exitCode, null, output);
  assert.ok((await fetch(base + '/api/health')).ok, output);
});

test('a database from the 8x8 version is upgraded without losing results', async () => {
  const [a, b, c] = players;
  const { id, white } = await match(a, b);
  await call(white.token, `/api/games/${id}/resign`, {});
  const unfinished = (await quick(c)).game.id;
  await db.query(`ALTER TABLE games DROP CONSTRAINT games_winner_check;
    ALTER TABLE games RENAME COLUMN white_id TO red_id;
    UPDATE games SET winner='red' WHERE winner='white';
    ALTER TABLE games ADD CONSTRAINT games_winner_check CHECK(winner IN ('red','black','draw'))`);
  await db.query("UPDATE games SET winner='red' WHERE id=$1", [id]);
  const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await db.query(schema); // every start of the server runs it again
  const { rows } = await db.query('SELECT id,status,winner FROM games WHERE id=ANY($1)', [[id, unfinished]]);
  assert.deepEqual(rows.find((g) => g.id === id), { id, status: 'finished', winner: 'white' });
  assert.equal(rows.find((g) => g.id === unfinished).status, 'cancelled');
});

test('every table is closed to the public Supabase key', async () => {
  const { rows } = await db.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND NOT relrowsecurity");
  assert.deepEqual(rows, []);
});
