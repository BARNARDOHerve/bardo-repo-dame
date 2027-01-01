// Server account and test wallet. Announces sign-in and sign-out to online.js.
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = 'dameSession';
  let token = null, user = null, pending = null, request = null, registering = false;

  const note = (text) => { $('serverMessage').textContent = text; };
  // crypto.randomUUID is missing on plain http addresses such as a Wi-Fi IP.
  const newKey = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

  async function api(url, body) {
    let res, data;
    try {
      res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) },
        body: body && JSON.stringify(body),
        // Never leave a button stuck on a weak signal. A payment can take the server 30 seconds.
        signal: AbortSignal.timeout?.(35000),
      });
      data = await res.json();
    } catch {
      throw Object.assign(new Error('Cannot reach the server. Check your connection and try again.'), { network: true });
    }
    if (res.status === 401 && token && url !== '/api/logout') window.dispatchEvent(new CustomEvent('dame:expired'));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return data;
  }

  // Kept for this browser tab only, so a refresh or an app switch does not sign you out.
  const remember = (value) => {
    try {
      if (value) sessionStorage.setItem(KEY, JSON.stringify(value));
      else sessionStorage.removeItem(KEY);
    } catch { /* storage blocked: stay signed in until the page closes */ }
  };

  function show() {
    $('serverAuth').hidden = !!token;
    $('serverPayments').hidden = !token;
    $('serverStatus').textContent = token ? `Signed in as ${user.name}` : '';
  }

  function setSession(next) {
    token = next?.token ?? null;
    user = next?.user ?? null;
    pending = request = null;
    remember(next);
    show();
    window.dispatchEvent(new CustomEvent('dame:session', { detail: next }));
  }

  // Each state has a word as well as a colour.
  const STATES = { succeeded: ['Succeeded', 'won'], pending: ['Pending', 'draw'], failed: ['Failed', 'lost'] };
  const rwf = (amount) => Number(amount).toLocaleString('en-US');

  function element(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function historyRow(t) {
    const deposit = t.direction === 'deposit';
    const when = new Date(t.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const [word, style] = STATES[t.status];
    return element('li', {},
      element('div', {}, element('b', { textContent: deposit ? 'Deposit' : 'Withdrawal' }),
        element('small', { textContent: `${DameProviders.find((p) => p.id === t.provider)?.name ?? t.provider}, ${when}` })),
      element('div', { className: 'end' }, element('b', { textContent: `${deposit ? '+' : '−'}${rwf(t.amount)} RWF` }),
        element('span', { className: 'tag ' + style, textContent: word })));
  }

  async function refresh() {
    const wallet = await api('/api/wallet');
    $('serverBalance').textContent = rwf(wallet.balance);
    window.dispatchEvent(new CustomEvent('dame:balance', { detail: wallet.balance }));
    $('serverHistory').replaceChildren(...(wallet.transactions.length ? wallet.transactions.map(historyRow)
      : [element('li', { className: 'muted', textContent: 'No payments yet.' })]));
  }

  // Disables a button while its request is running, which matters on slow connections.
  async function busy(button, work) {
    button.disabled = true;
    note('');
    try { await work(); } catch (e) { note(e.message); } finally { button.disabled = false; }
  }

  function setMode(register) {
    registering = register;
    $('nameField').hidden = $('passwordHint').hidden = !register;
    $('modeLogin').setAttribute('aria-pressed', String(!register));
    $('modeRegister').setAttribute('aria-pressed', String(register));
    $('authSubmit').textContent = register ? 'Create account' : 'Sign in';
    $('serverPassword').autocomplete = register ? 'new-password' : 'current-password';
    note('');
  }
  $('modeLogin').onclick = () => setMode(false);
  $('modeRegister').onclick = () => setMode(true);
  $('showPassword').onclick = () => {
    const input = $('serverPassword'), visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    $('showPassword').textContent = visible ? 'Hide' : 'Show';
    $('showPassword').setAttribute('aria-pressed', String(visible));
  };

  $('authForm').onsubmit = (event) => {
    event.preventDefault();
    busy($('authSubmit'), async () => {
      const data = await api(registering ? '/api/register' : '/api/login', {
        ...(registering && { name: $('serverName').value }),
        email: $('serverEmail').value.trim(),
        password: $('serverPassword').value,
      });
      $('serverPassword').value = '';
      setSession({ token: data.token, user: data.user });
      await refresh();
    });
  };

  $('serverLogout').onclick = () => busy($('serverLogout'), async () => {
    try { await api('/api/logout', {}); } catch (e) { if (e.status !== 401) throw e; }
    setSession(null);
    note('Signed out.');
  });

  // The side menu's sign-out goes through the account screen, where any problem is shown.
  $('sideLogout').onclick = () => { showView('account'); $('serverLogout').click(); };

  $('serverRefresh').onclick = () => busy($('serverRefresh'), async () => {
    const wallet = await api('/api/wallet');
    for (const t of wallet.transactions.filter((x) => x.gateway === 'irembopay' && x.status === 'pending').slice(0, 5)) await api('/api/payments/irembopay/' + t.id);
    await refresh();
  });

  $('serverIrembo').onclick = async () => {
    const amount = Number($('serverAmount').value), provider = $('serverProvider').value, phone = $('serverPhone').value.trim();
    const fingerprint = JSON.stringify([provider, phone, amount]), button = $('serverIrembo'), session = token;
    if (!request || request.fingerprint !== fingerprint) request = { fingerprint, key: newKey() };
    button.disabled = true;
    try {
      let payment = await api('/api/payments/irembopay', { provider, phone, amount, idempotencyKey: request.key });
      note('Request sent. Approve the prompt on your phone.');
      await refresh();
      for (let i = 0; i < 30 && payment.status === 'pending' && token === session; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        payment = await api('/api/payments/irembopay/' + payment.id);
      }
      if (token !== session) return;
      if (payment.status !== 'pending') request = null;
      await refresh();
      note(payment.status === 'succeeded' ? 'Test payment received. No real money moved.' : payment.status === 'failed' ? 'Payment failed or expired.' : 'Still waiting for confirmation. Press Refresh balance later.');
    } catch (e) {
      if (!e.network) request = null; // a lost connection keeps the key, so retrying cannot charge twice
      if (token === session) { note(e.message); await refresh().catch(() => {}); }
    } finally {
      button.disabled = false;
    }
  };

  async function pay(direction, button) {
    const amount = Number($('serverAmount').value), provider = $('serverProvider').value;
    const fingerprint = JSON.stringify([direction, provider, amount]);
    if (!pending || pending.fingerprint !== fingerprint) pending = { fingerprint, key: newKey() };
    await busy(button, async () => {
      await api('/api/payments/mock', { direction, provider, amount, idempotencyKey: pending.key });
      pending = null;
      await refresh();
      note('Simulation recorded. No real money moved.');
    });
  }
  // Every way to pay, grouped. Only mobile money can be tried against the IremboPay stand-in.
  // The prize calculator offers the same list, and notes the name.
  for (const [list, value] of [['serverProvider', 'id'], ['paymentMethod', 'name']]) {
    for (const group of new Set(DameProviders.map((p) => p.group))) {
      $(list).append(element('optgroup', { label: group },
        ...DameProviders.filter((p) => p.group === group).map((p) => element('option', { value: p[value], textContent: p.name }))));
    }
  }
  function chooseProvider() {
    const chosen = DameProviders.find((p) => p.id === $('serverProvider').value);
    $('phoneField').hidden = $('serverIrembo').hidden = !chosen.mobile;
    $('providerNote').hidden = !!chosen.mobile;
    $('providerNote').textContent = chosen.mobile ? ''
      : chosen.group === 'Banks' ? `With IremboPay this is paid at ${chosen.where}. Not connected yet, so use a simulation below.`
      : 'Card payments open on IremboPay’s own secure page, which is not connected yet. Use a simulation below. DAME never asks for a card number.';
  }
  $('serverProvider').addEventListener('change', chooseProvider);
  chooseProvider();

  $('serverDeposit').onclick = () => pay('deposit', $('serverDeposit'));
  $('serverWithdraw').onclick = () => pay('withdrawal', $('serverWithdraw'));

  window.addEventListener('dame:expired', () => {
    if (!token) return;
    setSession(null);
    note('Your session ended. Sign in again.');
  });

  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* nothing saved */ }
  if (saved?.token && saved.user) {
    setSession(saved);
    refresh().catch((e) => note(e.message));
  } else {
    show();
  }

  // Every script is listening by now: do what the visitor's address asks for.
  history.replaceState({ dame: true }, '');
  showView(location.hash.slice(1), { run: true });
})();
