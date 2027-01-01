// Screens, navigation, keyboard support, the guest name and the prize calculator.
const VIEWS = { play: 'playView', stats: 'dashboardView', account: 'accountView', players: 'playersView', games: 'gamesView', leaders: 'leadersView', rating: 'ratingView' };
// Every menu entry has its own address. view: the screen it shows.
// title and text: what the banner above it says. more: the link in the banner's corner.
// art: the picture beside the title, from art/culture.
const ROUTES = {
  home: { view: 'stats', title: 'Home', text: 'Your record, latest matches and ways to play.', more: ['Read the rules and how draws work', 'how-to-play'], art: 'dancers' },
  play: { view: 'play', title: 'Play', text: 'Carry on your online game, or start one.', more: ['Read the rules and how draws work', 'how-to-play'], art: 'warrior' },
  players: { view: 'players', title: 'Search players', text: 'Find a player by name and see their rating.', more: ['See the highest rated players', 'top-players'], art: 'inyambo' },
  'how-to-play': { view: 'play', title: 'How to play', text: 'The rules of international draughts, beside the board.', more: ['Try the rules against the computer', 'computer'], art: 'story' },
  'quick-match': { view: 'play', title: 'Quick match', text: 'Play online against the next player who is looking.', more: ['Read the rules and how draws work', 'how-to-play'], art: 'drummer' },
  'play-friend': { view: 'play', title: 'Play a friend', text: 'Send your friend the code to start a game.', more: ['Got a code from a friend? Join here', 'join-game'], art: 'drummer' },
  'join-game': { view: 'play', title: 'Join a game', text: 'Type the code your friend sent you.', more: ['No code? Start a game and send one', 'play-friend'], art: 'drummer' },
  computer: { view: 'play', title: 'Play the computer', text: 'Practise on your own. You play White.', more: ['Read the rules and how draws work', 'how-to-play'], art: 'warrior' },
  'same-screen': { view: 'play', title: 'Same screen', text: 'Two players take turns on this device.', more: ['Playing alone? Try the computer', 'computer'], art: 'warrior' },
  'my-games': { view: 'games', title: 'My games', text: 'Your last 50 online games and how each changed your rating.', more: ['See how your rating has moved', 'rating'], art: 'inyambo' },
  'top-players': { view: 'leaders', title: 'Top players', text: 'The highest ratings from finished online games.', more: ['Look up a player by name', 'players'], art: 'high-jump' },
  rating: { view: 'rating', title: 'Rating', text: 'Where you stand and how your rating has moved.', more: ['Look back at your games', 'my-games'], art: 'high-jump' },
  profile: { view: 'account', title: 'Profile', text: 'Your account and test wallet. No real money moves.', more: ['Check your rating and rank', 'rating'], art: 'inyambo' },
};
// Each picture's size, so its space is held while it loads.
const ART = { dancers: [333, 360], story: [584, 360], warrior: [321, 360], drummer: [252, 360], 'high-jump': [447, 360], inyambo: [514, 360] };
const ALIASES = { '': 'home', stats: 'home', account: 'profile' }; // older addresses keep working
const routeFor = (name) => ALIASES[name] ?? name;
const isRoute = (name) => Object.hasOwn(ROUTES, routeFor(name));

// run: the visitor asked for this screen, so it does its job (start a match, make a code).
// Coming Back to a screen only shows it.
function showView(name, { run = false } = {}) {
  const route = isRoute(name) ? routeFor(name) : 'home'; // the home page greets a new visitor
  const { view, title, text, more, art } = ROUTES[route];
  const [width, height] = ART[art];
  Object.assign(byId('bannerArt'), { width, height, src: `art/culture/${art}.webp` });
  document.body.dataset.view = view;
  byId('bannerTitle').textContent = title;
  byId('bannerText').textContent = text;
  byId('bannerMoreText').textContent = more[0];
  byId('bannerMore').dataset.to = more[1];
  for (const [screen, id] of Object.entries(VIEWS)) byId(id).hidden = screen !== view;
  const mark = (control, on) => (on ? control.setAttribute('aria-current', 'page') : control.removeAttribute('aria-current'));
  for (const control of document.querySelectorAll('[data-route]')) mark(control, control.dataset.route === route);
  if (view === 'stats') refreshDashboard();
  // Keeps the phone's Back button working between screens.
  if (routeFor(location.hash.slice(1)) !== route) history.pushState({ dame: true }, '', '#' + route);
  byId('main').scrollTop = 0;
  window.dispatchEvent(new CustomEvent('dame:view', { detail: { view, route, run } }));
}

// online.js reads invite links (#join=CODE), so they are left in the address for it.
const isInvite = () => location.hash.startsWith('#join=');
window.addEventListener('popstate', (event) => {
  const name = location.hash.slice(1);
  if (isInvite() || (name && !isRoute(name))) return; // e.g. the "Skip to content" link
  if (!event.state) history.replaceState({ dame: true }, ''); // a typed address or a link, not Back
  showView(name, { run: !event.state });
});
for (const control of document.querySelectorAll('[data-view]')) control.addEventListener('click', () => showView(control.dataset.view, { run: true }));
for (const control of document.querySelectorAll('[data-route]')) control.addEventListener('click', () => showView(control.dataset.route, { run: true }));
for (const brand of document.querySelectorAll('.brand')) brand.addEventListener('click', (event) => { event.preventDefault(); showView('home'); });

// Arrow keys walk the board; Enter or Space picks a square.
byId('board').addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE }[event.key];
  const at = squares.indexOf(event.target);
  if (!step || at < 0) return;
  event.preventDefault();
  const next = at + step;
  if (next < 0 || next >= SQUARES || (Math.abs(step) === 1 && Math.floor(next / SIZE) !== Math.floor(at / SIZE))) return;
  squares[at].tabIndex = -1;
  squares[next].tabIndex = 0;
  squares[next].focus();
});

// Restarting a game in progress takes a second tap.
let restartTimer = null;
const newGameButton = byId('newGameButton');
function disarmRestart() {
  clearTimeout(restartTimer);
  restartTimer = null;
  newGameButton.textContent = 'New game';
}
newGameButton.addEventListener('click', () => {
  if (moved && !state.result && !restartTimer) {
    newGameButton.textContent = 'Tap again to restart';
    restartTimer = setTimeout(disarmRestart, 3000);
    return;
  }
  disarmRestart();
  resetGame();
});
byId('flipButton').addEventListener('click', flipBoard);
byId('bannerMore').addEventListener('click', () => showView(byId('bannerMore').dataset.to, { run: true }));
for (const button of document.querySelectorAll('[data-level]')) button.addEventListener('click', () => setLevel(button.dataset.level));

/* Guest name kept on this device */
function getDemoPlayer() {
  try { return JSON.parse(localStorage.getItem('dameDemoPlayer') || 'null'); } catch { return null; }
}
function escapeTxt(text) {
  return String(text).replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]);
}
function renderAccount() {
  const player = getDemoPlayer();
  byId('accountForm').hidden = !!player;
  byId('logoutBtn').hidden = !player;
  byId('accountStatus').textContent = player
    ? `Playing as ${player.name} (${player.id}) on this device.`
    : 'Used for stats on this device. It is not an online account.';
}
byId('accountForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = byId('playerName').value.trim();
  if (!name) return byId('playerName').focus();
  const id = 'DAME-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  localStorage.setItem('dameDemoPlayer', JSON.stringify({ name, id }));
  renderAccount();
  refreshDashboard();
});
byId('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('dameDemoPlayer');
  renderAccount();
  refreshDashboard();
});

/* Prize calculator (demonstration only) */
const formatRwf = (n) => Math.round(n).toLocaleString('en-US') + ' RWF';
function prizeAmounts() {
  const raw = Number(byId('entryFee').value || 0);
  const stake = Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const pool = stake * 2, fee = pool * 0.02;
  return { stake, pool, fee, payout: pool - fee };
}
function updatePrizePreview() {
  const a = prizeAmounts();
  byId('prizePreview').innerHTML = `<div>Each player pays: <b>${formatRwf(a.stake)}</b></div><div>Prize pool: <b>${formatRwf(a.pool)}</b></div><div>Commission (2%): <b>${formatRwf(a.fee)}</b></div><div>Winner receives: <b>${formatRwf(a.payout)}</b></div>`;
}
function getPaymentHistory() {
  try { return JSON.parse(localStorage.getItem('damePaymentHistory') || '[]'); } catch { return []; }
}
function showPaymentHistory() {
  const entries = getPaymentHistory();
  byId('paymentHistory').innerHTML = entries.length
    ? entries.slice(0, 5).map((x) => `<div class="activity-item"><span>${formatRwf(x.payout)} payout, simulation only</span><span class="muted">${escapeTxt(x.date)}</span></div>`).join('')
    : '<p class="muted">No simulated payouts yet.</p>';
}
byId('entryFee').addEventListener('input', updatePrizePreview);
byId('historyButton').addEventListener('click', showPaymentHistory);
byId('payoutButton').addEventListener('click', () => {
  const a = prizeAmounts();
  if (a.stake <= 0) { byId('paymentNotice').textContent = 'Enter an entry fee above zero.'; return; }
  const record = { date: new Date().toLocaleString(), stake: a.stake, pool: a.pool, commission: a.fee, payout: a.payout, method: byId('paymentMethod').value, status: 'SIMULATION ONLY' };
  localStorage.setItem('damePaymentHistory', JSON.stringify([record, ...getPaymentHistory()].slice(0, 20)));
  byId('paymentNotice').textContent = `Recorded: winner ${formatRwf(a.payout)}, commission ${formatRwf(a.fee)}. No money was requested or sent.`;
  showPaymentHistory();
});

restoreGame();
renderAccount();
refreshDashboard();
updatePrizePreview();
if (!isInvite()) showView(location.hash.slice(1));
