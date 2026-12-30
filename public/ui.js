// Screens, navigation, keyboard support, the guest name and the prize calculator.
const VIEWS = { play: 'playView', stats: 'dashboardView', account: 'accountView' };

function showView(view) {
  const next = VIEWS[view] ? view : 'play';
  for (const [name, id] of Object.entries(VIEWS)) byId(id).hidden = name !== next;
  for (const tab of document.querySelectorAll('.tab')) {
    if (tab.dataset.view === next) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (next === 'stats') refreshDashboard();
  // Keeps the phone's Back button working between screens.
  if ((location.hash.slice(1) || 'play') !== next) history.pushState(null, '', '#' + next);
  window.scrollTo(0, 0);
  window.dispatchEvent(new CustomEvent('dame:view', { detail: next }));
}

// online.js reads invite links (#join=CODE), so they are left in the address for it.
const isInvite = () => location.hash.startsWith('#join=');
window.addEventListener('popstate', () => { if (!isInvite()) showView(location.hash.slice(1)); });
window.addEventListener('hashchange', () => { if (VIEWS[location.hash.slice(1)]) showView(location.hash.slice(1)); });
for (const control of document.querySelectorAll('[data-view]')) control.addEventListener('click', () => showView(control.dataset.view));
document.querySelector('.brand').addEventListener('click', (event) => { event.preventDefault(); showView('play'); });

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
