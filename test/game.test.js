// Runs the page's own game scripts against a minimal stand-in for the browser.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const rulesSource = fs.readFileSync(new URL('../public/rules.js', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
let run, store;

beforeEach(() => {
  store = {};
  load();
});

// Opens the page: whatever is in storage is what an earlier visit left there.
function load() {
  const element = () => ({ style: {}, dataset: {}, classList: { add() {}, toggle() {} }, appendChild() {}, setAttribute() {} });
  const elements = {};
  const context = vm.createContext({
    document: { getElementById: (id) => (elements[id] ??= element()), createElement: element, querySelectorAll: () => [] },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    getDemoPlayer: () => null, escapeTxt: String,
  });
  vm.runInContext(rulesSource, context);
  vm.runInContext(source, context);
  run = (code) => vm.runInContext(code, context);
  run('restoreGame()'); // ui.js does this when the page loads
}

// pieces use official square numbers 1-50: ['white', 28] or ['black', 17, 'king']
const at = (number) => {
  const r = Math.floor((number - 1) / 5);
  return [r, ((number - 1) % 5) * 2 + (r % 2 ? 0 : 1)];
};
function position(turn, pieces) {
  const board = Array.from({ length: 10 }, () => Array(10).fill(null));
  for (const [color, number, king] of pieces) {
    const [r, c] = at(number);
    board[r][c] = { color, king: king === 'king' };
  }
  run(`resetGame();state=DameRules.createState(${JSON.stringify(board)},'${turn}');render()`);
}
const move = (from, to) => { for (const square of [from, to]) run(`clickSq(${at(square)})`); };
const pieceOn = (number) => run(`state.board[${at(number)[0]}][${at(number)[1]}]`);
const message = () => run("document.getElementById('msg').textContent");
const stats = () => JSON.parse(store.dameStats ?? '{"games":0,"wins":0,"losses":0}');
const counts = () => { const { games, wins, losses } = stats(); return [games, wins, losses]; };

test('blocking the opponent wins the game', () => {
  position('white', [['white', 50], ['white', 11], ['black', 45]]);
  move(11, 7);
  assert.equal(message(), 'White wins!');
  assert.equal(run('state.result.reason'), 'blocked');
});

test('a guest who wins as White is given the win', () => {
  position('white', [['white', 28], ['black', 23]]);
  move(28, 19);
  assert.equal(message(), 'White wins!');
  assert.deepEqual(counts(), [1, 1, 0]);
});

test('a smaller capture is refused when a bigger one exists', () => {
  position('white', [['white', 28], ['white', 35], ['black', 23], ['black', 13], ['black', 30]]);
  move(35, 24);
  assert.ok(pieceOn(35), 'the piece did not move');
  assert.equal(run('state.turn'), 'white');
});

test('a multiple capture removes the pieces when the turn ends', () => {
  position('white', [['white', 28], ['black', 23], ['black', 13], ['black', 1]]);
  move(28, 19);
  assert.equal(message(), 'Capture again!');
  assert.ok(pieceOn(23));
  run(`clickSq(${at(8)})`);
  assert.equal(pieceOn(23), null);
  assert.equal(pieceOn(13), null);
  assert.equal(run('state.turn'), 'black');
});

test('a draw is announced and counted', () => {
  position('white', [['white', 46, 'king'], ['white', 36], ['black', 3, 'king'], ['black', 15]]);
  run('state.quiet=49');
  move(46, 41);
  assert.match(message(), /^Draw: 25 moves/);
  assert.deepEqual(counts(), [1, 0, 0]);
  assert.equal(stats().history[0].result, 'Draw');
});

test('a new game forgets earlier positions', () => {
  run('state.quiet=20;state.seen.old=2;resetGame()');
  assert.equal(run('state.quiet'), 0);
  assert.equal(run('Object.keys(state.seen).length'), 1);
  assert.equal(run('state.turn'), 'white');
});

test('a game in progress is still there after a reload', () => {
  position('white', [['white', 28], ['black', 23], ['black', 13], ['black', 1]]);
  move(28, 19); // half way through a double capture
  load();
  assert.equal(message(), 'Capture again!');
  assert.ok(pieceOn(19));
  run(`clickSq(${at(8)})`);
  assert.equal(pieceOn(13), null);
  assert.equal(run('state.turn'), 'black');
});

test('a new game, a finished one or unreadable storage starts fresh', () => {
  position('white', [['white', 28], ['black', 23]]);
  move(28, 19); // White wins
  load();
  assert.equal(run('state.result'), null);
  move(31, 26);
  run('resetGame()');
  load();
  assert.equal(message(), 'Select a piece to move.');
  for (const junk of ['not json', '{}', '{"state":{"board":[]}}']) {
    store.dameLocalGame = junk;
    load();
    assert.equal(run('state.turn'), 'white', junk);
  }
});

test('style and layout tags are all closed', () => {
  const markup = html.replace(/<script>[\s\S]*?<\/script>/g, '');
  const open = [];
  for (const [, closing, tag] of markup.matchAll(/<(\/?)(style|main|section|div)\b/g)) {
    if (!closing) open.push(tag);
    else assert.equal(open.pop(), tag, `unexpected </${tag}>`);
  }
  assert.deepEqual(open, []);
});

test('the computer answers as Black, and each kind of game is kept', async () => {
  move(31, 26); // a two-player game is under way
  // Stand-ins for the worker the page asks, and for its pause between jumps.
  run(`globalThis.setTimeout = (then) => then();
    globalThis.Worker = class { postMessage({ id, state }) { const m = DameRules.legalMoves(state)[0]; this.onmessage({ data: { id, moves: [m] } }); } };`);
  run("setOpponent('computer')");
  assert.equal(run('state.turn'), 'white');
  assert.ok(pieceOn(31), 'the computer game starts from the beginning');
  move(32, 28);
  assert.equal(run('state.turn'), 'white', 'the computer has had its turn');
  assert.equal(run("state.board.flat().filter((p) => p?.color === 'black').length"), 20);
  assert.equal(pieceOn(32), null);
  run("setOpponent('screen')");
  assert.ok(pieceOn(26), 'the two-player game is where it was');
  assert.equal(run('state.turn'), 'black');
});

test('nobody can move for the computer while it is thinking', () => {
  run("globalThis.Worker = class { postMessage() {} }; setOpponent('computer')");
  move(31, 26);
  assert.equal(message(), 'The computer is thinking…');
  move(20, 25); // a Black man
  assert.ok(pieceOn(20), 'it did not move');
  assert.equal(run('state.turn'), 'black');
});
