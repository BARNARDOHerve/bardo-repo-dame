// The board, the games played on this device (two players, or against the computer) and its stats.
// online.js takes the board over while an online match is on screen.
let state, selected = null, flipped = false, resultSaved = false, moved = false;
let squares = null, shown = null, lastMove = null;
const SIZE = DameRules.SIZE, SQUARES = SIZE * SIZE;
const drawReasons = {
  repetition: 'Draw: the same position came up three times.',
  'twenty-five-moves': 'Draw: 25 moves each with only Kings moving and no capture.',
  'sixteen-moves': 'Draw: the 16-move limit against a lone King ran out.',
  'five-moves': 'Draw: the 5-move limit against a lone King ran out.',
};
const byId = (id) => document.getElementById(id);
const onlineActive = () => !!globalThis.dameOnline?.active();
const setMessage = (text) => { byId('msg').textContent = text; };

// Who the player on this device is up against: a friend beside them, or the computer
// (which plays Black). Each kind of game is saved on its own, so switching loses neither.
const SAVE_KEYS = { screen: 'dameLocalGame', computer: 'dameComputerGame' };
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } };
let opponent = stored('dameOpponent') === 'computer' ? 'computer' : 'screen';
let level = Object.hasOwn(LEVEL_NAMES, stored('dameLevel') ?? '') ? stored('dameLevel') : 'medium';
let worker = null, thinking = false, ticket = 0;

const computerToMove = () => opponent === 'computer' && !state.result && state.turn === 'black';

// Forgets any move the computer is still working on.
function stopComputer() {
  ticket++;
  thinking = false;
}

function maybeThink() {
  if (thinking || onlineActive() || !computerToMove()) return;
  thinking = true;
  const id = ++ticket;
  setMessage('The computer is thinking…');
  try {
    if (!worker) {
      worker = new Worker('ai.js');
      worker.onmessage = ({ data }) => playComputer(data.id, data.moves);
      worker.onerror = () => { stopComputer(); worker = null; setMessage('The computer could not start. Reload the page and try again.'); };
    }
    worker.postMessage({ id, state, level });
  } catch {
    setMessage('This browser cannot run the computer player.');
  }
}

// Plays the computer's turn a jump at a time, slowly enough to follow.
function playComputer(id, moves) {
  if (id !== ticket || !moves) return;
  const [move, ...rest] = moves;
  setTimeout(() => {
    if (id !== ticket) return;
    if (onlineActive()) return stopComputer(); // an online game has the board now
    if (!rest.length) thinking = false;
    applyMove(move.from, { r: move.r, c: move.c });
    if (rest.length) playComputer(id, rest);
  }, 450);
}

function saveGame() {
  store(SAVE_KEYS[opponent], JSON.stringify({ state, flipped }));
}

function forgetSavedGame() {
  try { localStorage.removeItem(SAVE_KEYS[opponent]); } catch { /* nothing was saved */ }
}

// A reload, or a phone dropping a background tab, must not lose the game on this device.
function restoreGame() {
  try {
    const saved = JSON.parse(stored(SAVE_KEYS[opponent]));
    if (saved.state.board.length === SIZE && !saved.state.result && DameRules.legalMoves(saved.state).length) {
      ({ state, flipped } = saved);
      selected = state.chain;
      moved = true;
      resultSaved = false;
      forgetMoves();
      render();
      if (!thinking) setMessage(state.chain ? 'Capture again!' : 'Your game is where you left it.');
      return;
    }
  } catch { /* nothing saved, or saved by an older version */ }
  resetGame();
}

// Drops the "last move" highlight when the board is replaced by another game's.
function forgetMoves() { shown = null; lastMove = null; }

// The squares are made once, so keyboard focus stays put between moves.
function buildBoard() {
  const board = byId('board');
  board.innerHTML = '';
  squares = Array.from({ length: SQUARES }, (_, at) => {
    const square = document.createElement('button');
    square.type = 'button';
    square.tabIndex = at === SQUARES - SIZE ? 0 : -1;
    square.onclick = () => clickSq(Number(square.dataset.r), Number(square.dataset.c));
    board.appendChild(square);
    return square;
  });
}

// info: { names: {white, black}, turn: colour to move or null, must: squares forced to capture,
//         taken: pieces captured this turn that are still on the board }
function drawBoard(board, chosen, moves, flip, info) {
  if (!squares) buildBoard();
  const now = board.flat().map((p) => (p ? p.color + (p.king ? ' king' : '') : ''));
  let slid = null;
  if (shown && now.some((v, i) => v !== shown[i])) {
    lastMove = null;
    const arrived = now.map((v, i) => (v && !shown[i] ? i : -1)).filter((i) => i >= 0);
    if (arrived.length === 1) {
      const color = now[arrived[0]].split(' ')[0];
      const left = shown.map((v, i) => (v.startsWith(color) && !now[i] ? i : -1)).filter((i) => i >= 0);
      if (left.length === 1) lastMove = slid = { from: left[0], to: arrived[0] };
    }
  }
  shown = now;

  for (let at = 0; at < SQUARES; at++) {
    const i = flip ? SQUARES - 1 - at : at, r = Math.floor(i / SIZE), c = i % SIZE, piece = now[i], square = squares[at];
    const captured = info.taken.some((m) => m.r === r && m.c === c);
    const move = moves.find((m) => m.r === r && m.c === c);
    const isSelected = chosen?.r === r && chosen?.c === c;
    const forced = !isSelected && info.must.some((m) => m.r === r && m.c === c);
    square.className = ['sq', (r + c) % 2 ? 'dark' : 'light', isSelected && 'selected', move && (move.cap ? 'capturehint' : 'hint'),
      lastMove && (lastMove.from === i || lastMove.to === i) && 'last', forced && 'must', captured && 'taken'].filter(Boolean).join(' ');
    square.dataset.r = r;
    square.dataset.c = c;
    if (square.dataset.piece !== piece) {
      square.dataset.piece = piece;
      square.innerHTML = piece ? `<span class="piece ${piece}"></span>` : '';
    }
    const where = (r + c) % 2 ? 'square ' + DameRules.squareNumber(r, c) : 'light square';
    square.setAttribute('aria-label', [where, piece || 'empty', isSelected && 'selected', move && 'you can move here', forced && 'must capture', captured && 'captured'].filter(Boolean).join(', '));
  }

  // Slide the piece that just moved, unless the player prefers less motion.
  if (slid && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    const place = (i) => (flip ? SQUARES - 1 - i : i);
    const from = place(slid.from), to = place(slid.to), step = 100 / 0.78;
    const x = ((from % SIZE) - (to % SIZE)) * step, y = (Math.floor(from / SIZE) - Math.floor(to / SIZE)) * step;
    squares[to].firstElementChild?.animate?.([{ transform: `translate(${x}%, ${y}%)`, zIndex: 3 }, { transform: 'none', zIndex: 3 }], { duration: 220, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }

  byId('turnCard').dataset.turn = info.turn || ''; // shows that colour's piece beside the heading

  for (const [where, color] of [['top', flip ? 'white' : 'black'], ['bottom', flip ? 'black' : 'white']]) {
    const left = now.filter((v) => v.startsWith(color)).length;
    byId(where + 'Disc').className = 'disc ' + color;
    byId(where + 'Name').textContent = info.names[color];
    byId(where + 'Pieces').textContent = left + (left === 1 ? ' piece' : ' pieces');
    byId(where + 'Player').classList.toggle('to-move', info.turn === color);
  }
}

function render() {
  if (onlineActive()) return dameOnline.render();
  const all = state.result ? [] : DameRules.legalMoves(state);
  const computer = opponent === 'computer';
  drawBoard(state.board, selected, selected ? DameRules.movesFrom(state, selected.r, selected.c) : [], flipped, {
    names: computer ? { white: 'You', black: `Computer (${LEVEL_NAMES[level]})` } : { white: 'White', black: 'Black' },
    taken: state.taken,
    turn: state.result ? null : state.turn,
    must: all[0]?.cap && !computerToMove() ? all.map((m) => m.from) : [],
  });
  byId('topTime').textContent = byId('bottomTime').textContent = '';
  byId('turn').textContent = state.result ? 'Game over'
    : computer ? (state.turn === 'white' ? 'Your turn' : 'Computer\'s turn')
    : (state.turn === 'white' ? 'White' : 'Black') + '\'s turn';
  showComputerBox();
  maybeThink();
}

function showComputerBox() {
  byId('computerBox').hidden = opponent !== 'computer';
  for (const button of document.querySelectorAll('[data-level]')) button.setAttribute('aria-pressed', String(button.dataset.level === level));
}

function setLevel(next) {
  level = next;
  store('dameLevel', level);
  render();
}

// Switches the device's board between two players and the computer.
function setOpponent(next) {
  if (onlineActive()) return false;
  if (next !== opponent) {
    stopComputer();
    opponent = next;
    store('dameOpponent', opponent);
    selected = null;
    forgetMoves();
    restoreGame();
  }
  return true;
}

function resetGame() {
  if (onlineActive()) return;
  stopComputer();
  state = DameRules.newGame();
  selected = null;
  resultSaved = false;
  moved = false;
  forgetSavedGame();
  forgetMoves();
  render();
  setMessage(opponent === 'computer' ? 'You play White. Select a piece to move.' : 'Select a piece to move.');
}

function clickSq(r, c) {
  if (onlineActive()) return dameOnline.click(r, c);
  if (state.result || computerToMove()) return;
  if (selected && DameRules.movesFrom(state, selected.r, selected.c).some((m) => m.r === r && m.c === c)) return applyMove(selected, { r, c });
  const piece = state.board[r][c], chain = state.chain;
  if (piece && piece.color === state.turn && (!chain || (chain.r === r && chain.c === c))) {
    selected = { r, c };
    render();
    setMessage(chain ? 'Continue capturing with this piece.' : DameRules.movesFrom(state, r, c).length ? 'Choose a highlighted square.' : 'That piece cannot move. Pick another.');
  } else if (!chain) {
    selected = null;
    render();
    setMessage('Select one of your pieces.');
  }
}

function applyMove(from, to) {
  state = DameRules.applyMove(state, from, to);
  selected = state.chain;
  moved = true;
  saveGame();
  if (state.result) {
    const { winner, reason } = state.result;
    setMessage(winner === 'draw' ? drawReasons[reason]
      : opponent === 'computer' ? (winner === 'white' ? 'You win!' : 'The computer wins.')
      : (winner === 'white' ? 'White' : 'Black') + ' wins!');
    if (!resultSaved) { saveResult(winner); resultSaved = true; }
  } else if (!computerToMove()) {
    setMessage(state.chain ? 'Capture again!' : 'Select a piece to move.');
  }
  render();
}

function flipBoard() {
  flipped = !flipped;
  if (moved) saveGame();
  render();
}

function getStats() {
  try {
    return JSON.parse(localStorage.getItem('dameStats') || '{"games":0,"wins":0,"losses":0,"history":[]}');
  } catch {
    return { games: 0, wins: 0, losses: 0, history: [] };
  }
}

// Stats are counted from White's side, with or without a saved name.
function saveResult(winner) {
  const stats = getStats(), player = getDemoPlayer();
  const result = winner === 'draw' ? 'Draw' : winner === 'white' ? 'Win' : 'Loss';
  stats.games++;
  if (result === 'Win') stats.wins++;
  else if (result === 'Loss') stats.losses++;
  const name = (player ? player.name : 'Guest') + (opponent === 'computer' ? ` against the computer (${LEVEL_NAMES[level]})` : '');
  stats.history.unshift({ result, player: name, date: new Date().toLocaleString() });
  stats.history = stats.history.slice(0, 5);
  localStorage.setItem('dameStats', JSON.stringify(stats));
  refreshDashboard();
}

function refreshDashboard() {
  const stats = getStats(), player = getDemoPlayer();
  byId('statGames').textContent = stats.games;
  byId('statWins').textContent = stats.wins;
  byId('statLosses').textContent = stats.losses;
  byId('statRate').textContent = (stats.games ? Math.round((stats.wins / stats.games) * 100) : 0) + '%';
  byId('devicePlayer').textContent = player ? player.name + ' on this device' : 'Guest on this device';
  byId('recentActivity').innerHTML = stats.history.length
    ? stats.history.map((x) => '<div class="activity-item"><span>' + escapeTxt(x.result) + ', ' + escapeTxt(x.player) + '</span><span class="muted">' + escapeTxt(x.date) + '</span></div>').join('')
    : '<p class="muted">No completed games yet.</p>';
}
