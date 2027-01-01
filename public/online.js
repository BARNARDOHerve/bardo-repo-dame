// Online play: lobby, live updates and moves. The server decides what is legal.
// Uses drawBoard, forgetMoves, setMessage, render, showView and flipped from app.js and ui.js.
(() => {
  const $ = (id) => document.getElementById(id);
  const REASONS = {
    captured: 'all pieces captured', blocked: 'no moves left', resigned: 'resignation', timeout: 'time ran out',
    repetition: 'same position three times', 'twenty-five-moves': '25 moves each with only Kings moving',
    'sixteen-moves': '16-move limit against a lone King', 'five-moves': '5-move limit against a lone King', agreed: 'both players agreed',
  };
  const LIVE = ['waiting', 'active'];
  let session = null, game = null, selected = null, stream = null, past = [];
  let notice = '', busy = false, confirming = '', clockOffset = 0, returnToPlay = false;
  let polling = false, lastPoll = 0, unreachable = false;

  // An invite link looks like /#join=ABC123. The code stays in the browser until sign-in.
  let pendingJoin = null;
  try { pendingJoin = sessionStorage.getItem('dameJoin'); } catch { /* storage blocked */ }
  function readInvite() {
    const invited = /^#join=([A-Za-z0-9]{6})$/.exec(location.hash)?.[1];
    if (!invited) return false;
    pendingJoin = invited.toUpperCase();
    try { sessionStorage.setItem('dameJoin', pendingJoin); } catch { /* kept until the page reloads */ }
    history.replaceState(null, '', location.pathname);
    return true;
  }
  readInvite();
  const forgetJoin = () => {
    pendingJoin = null;
    try { sessionStorage.removeItem('dameJoin'); } catch { /* nothing to clear */ }
  };

  const active = () => game?.status === 'active' || game?.status === 'finished';
  const myTurn = () => game?.status === 'active' && game.turn === game.yourColor;
  const opponentName = () => game.players[game.yourColor === 'white' ? 'black' : 'white'];
  const movesFromSquare = (r, c) => game.legalMoves.filter((m) => m.from.r === r && m.from.c === c);
  const boardFlipped = () => (game.yourColor === 'black') !== flipped;

  function setNetwork() {
    const text = !navigator.onLine ? 'You are offline. Play resumes when the connection returns.'
      : unreachable ? 'Cannot reach the server. Retrying.' : '';
    $('netBanner').textContent = text;
    $('netBanner').hidden = !text;
  }

  async function api(path, body) {
    let res, data;
    try {
      res = await fetch(path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + session.token, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout?.(15000),
      });
      data = await res.json();
    } catch {
      unreachable = true;
      setNetwork();
      throw Object.assign(new Error('Cannot reach the server. Check your connection and try again.'), { network: true });
    }
    unreachable = false;
    setNetwork();
    if (res.status === 401) window.dispatchEvent(new CustomEvent('dame:expired'));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // Names come from other players, so everything is built as text, never as HTML.
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(Boolean));
    return node;
  }
  const button = (label, onclick, style = '') => el('button', { type: 'button', textContent: label, onclick, className: 'btn ' + style });
  const line = (text, className = '') => el('p', { textContent: text, className });

  function historyList() {
    if (!past.length) return null;
    return el('div', { className: 'history' }, el('h3', { textContent: 'Your recent online games' }),
      ...past.slice(0, 5).map((g) => line(`${g.result === 'won' ? 'Won' : g.result === 'lost' ? 'Lost' : 'Draw'} against ${g.opponent} (${REASONS[g.reason]})`)));
  }

  function goToSignIn() {
    returnToPlay = true;
    showView('account');
    $('serverEmail').focus();
  }

  function shareControl() {
    const link = `${location.origin}/#join=${game.code}`;
    const status = line('', 'muted');
    if (navigator.share) {
      return el('div', { className: 'stack' }, button('Share invite link', () => navigator.share({ title: 'Play DAME with me', url: link }).catch(() => {}), 'primary'), status);
    }
    if (navigator.clipboard) {
      return el('div', { className: 'stack' }, button('Copy invite link', () => navigator.clipboard.writeText(link).then(() => { status.textContent = 'Link copied.'; }), 'primary'), status);
    }
    return line('Or send this link: ' + link, 'muted'); // plain http has no share or copy button
  }

  // Both buttons need a second tap, so a slip of the finger cannot end the game.
  function twice(key, label, again, action, style) {
    return button(confirming === key ? again : label, () => {
      if (confirming === key) {
        confirming = '';
        return action();
      }
      confirming = key;
      renderPanel();
    }, style);
  }

  function drawControls() {
    const answer = (action) => act(`/api/games/${game.id}/draw`, { action });
    const resign = twice('resign', 'Resign', 'Tap again to resign', () => act(`/api/games/${game.id}/resign`, {}), 'danger');
    if (game.drawOffer && game.drawOffer !== game.yourColor) {
      return [
        el('div', { className: 'offer' }, el('p', { textContent: `${opponentName()} offers a draw.` }),
          el('div', { className: 'pair' }, button('Accept draw', () => answer('accept'), 'primary'), button('Decline', () => answer('decline')))),
        resign,
      ];
    }
    const offer = twice('draw', game.drawOffer ? 'Draw offered' : 'Offer draw', 'Tap again to offer', () => answer('offer'), 'quiet');
    offer.disabled = !game.canOfferDraw;
    return [
      el('div', { className: 'pair' }, offer, resign),
      game.drawOffer ? line('Waiting for your opponent to answer.', 'muted')
        : game.canOfferDraw ? null : line('You can offer a draw again after your next move.', 'muted'),
    ];
  }

  function panel() {
    if (!session) {
      return pendingJoin
        ? [line('A friend invited you. Sign in to join their game.'), button('Sign in to join', goToSignIn, 'primary')]
        : [line('Sign in to play people online. Online games are free.', 'muted')];
    }
    if (!game) return [historyList()];
    if (game.status === 'waiting') {
      // Leaving the matching address too, so a reload does not start searching again.
      const cancel = button('Cancel', () => act(`/api/games/${game.id}/cancel`, {}).then(() => showView('play')), 'quiet');
      if (game.kind === 'quick') return [el('p', { className: 'waiting' }, el('span', { className: 'spinner' }), 'Looking for an opponent'), cancel];
      return [line('Send your friend this code', 'muted'), line(game.code, 'code'), shareControl(), cancel];
    }
    if (game.status === 'active') {
      return [
        game.opponentOnline ? null : line('Your opponent is not connected. Their clock still runs on their turn.', 'error'),
        ...drawControls(),
      ];
    }
    const kind = game.kind;
    return [button('Play again', () => { leave(); act('/api/games', { kind }); }, 'primary'),
      button('Back to the local board', leave, 'quiet'), historyList()];
  }

  const outcome = () => (game.winner === 'draw' ? 'Draw' : game.winner === game.yourColor ? 'You won' : 'You lost');
  const why = () => REASONS[game.reason].replace(/^./, (first) => first.toUpperCase());

  function renderPanel() {
    $('onlineStatus').replaceChildren(...panel().filter(Boolean));
    $('modes').hidden = !!game;
    $('lobby').toggleAttribute('data-online', !!game); // the computer's settings step aside
    $('newGameButton').hidden = active();
    // Seen on the browser tab when the player is looking at something else.
    document.title = myTurn() ? 'Your turn — DAME' : 'DAME — Checkers';
    window.dispatchEvent(new CustomEvent('dame:status', { detail: { status: game?.status ?? null, myTurn: !!myTurn() } }));
  }

  // Draws the online board into the same grid the local game uses.
  function renderBoard() {
    const moves = game.legalMoves;
    const names = { ...game.players };
    names[game.yourColor] += ' (you)';
    drawBoard(game.board, selected, selected ? movesFromSquare(selected.r, selected.c) : [], boardFlipped(), {
      names,
      taken: game.taken ?? [],
      turn: game.status === 'active' ? game.turn : null,
      must: moves[0]?.cap ? moves.map((m) => m.from) : [],
    });
    $('turn').textContent = game.status === 'finished' ? outcome() : myTurn() ? 'Your turn' : `${opponentName()}'s turn`;
    setMessage(notice || (game.status === 'finished' ? why()
      : !myTurn() ? 'Waiting for your opponent.'
      : game.chain ? 'Capture again!'
      : selected ? 'Choose a highlighted square.'
      : moves[0]?.cap ? 'You must capture the most pieces you can.' : 'Select a piece to move.'));
    showClock();
  }

  function showClock() {
    if (!active()) return;
    const bottomColor = boardFlipped() ? 'black' : 'white';
    const seconds = game.status === 'active' ? Math.max(0, Math.ceil((Date.parse(game.deadline) - Date.now() - clockOffset) / 1000)) : null;
    for (const [id, mine] of [['bottomTime', game.turn === bottomColor], ['topTime', game.turn !== bottomColor]]) {
      $(id).textContent = seconds !== null && mine ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
      $(id).classList.toggle('low', seconds !== null && seconds <= 10);
    }
  }

  function redraw() {
    renderPanel();
    render();
  }

  function closeStream() {
    stream?.attempt?.abort();
    stream = null;
  }

  function leave() {
    closeStream();
    const wasShown = active();
    game = null;
    selected = null;
    notice = '';
    if (wasShown) forgetMoves();
    redraw();
    if (wasShown) setMessage('Select a piece to move.');
  }

  // Takes a game as the server describes it and updates the screen.
  function apply(view) {
    if (game && view.id === game.id && (view.version < game.version || (view.version === game.version && view.drawSeq < game.drawSeq))) return; // arrived late
    if (view.status === 'cancelled') {
      if (view.id !== game?.id) return;
      leave();
      if (view.reason === 'expired') $('lobbyMsg').textContent = 'Nobody joined within 10 minutes. Try again when you are ready.';
      return;
    }
    const isNew = game?.id !== view.id;
    const wasActive = !isNew && game.status === 'active';
    const changed = isNew || game.version !== view.version;
    const offerArrived = view.drawOffer && view.drawOffer !== view.yourColor && (isNew || view.drawSeq !== game.drawSeq);
    game = view;
    clockOffset = Date.parse(view.serverTime) - Date.now();
    if (isNew) {
      forgetMoves();
      $('lobbyExtra').replaceChildren();
    }
    if (changed) {
      selected = view.chain && myTurn() ? view.chain : null;
      notice = '';
      confirming = '';
    }
    if (view.status === 'active' && !wasActive) showView('play');
    if (view.status === 'finished') {
      closeStream();
      loadHistory();
    }
    redraw();
    if (offerArrived) $('onlineStatus').scrollIntoView({ block: 'nearest' }); // phones: below the board
  }

  // Shows a game and keeps listening for changes while it is open.
  function watch(view) {
    if (!view) return;
    apply(view);
    if (!LIVE.includes(game?.status) || stream?.id === game.id) return;
    closeStream();
    const current = (stream = { id: game.id, attempt: null, startedAt: Date.now(), heardAt: Date.now(), heard: false });
    listen(current);
  }

  async function listen(current) {
    while (stream === current) {
      current.attempt = new AbortController();
      current.startedAt = Date.now();
      try {
        const res = await fetch(`/api/games/${current.id}/events`, {
          headers: { Authorization: 'Bearer ' + session.token },
          signal: current.attempt.signal,
        });
        if (res.status === 401) return window.dispatchEvent(new CustomEvent('dame:expired'));
        if (!res.ok) throw new Error('stream refused');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          current.heard = true;
          current.heardAt = Date.now();
          unreachable = false;
          setNetwork();
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop();
          for (const block of blocks) if (block.startsWith('data: ') && stream === current) apply(JSON.parse(block.slice(6)));
        }
      } catch { /* dropped or blocked: polling covers the gap until it reconnects */ }
      if (stream === current) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  // Some mobile networks and proxies hold live streams back. Ask directly when the stream is quiet.
  async function poll() {
    if (polling || !session || !LIVE.includes(game?.status)) return;
    polling = true;
    lastPoll = Date.now();
    const id = game.id;
    try {
      const data = await api(`/api/games/${id}?have=${game.version}.${game.drawSeq}`);
      if (game?.id !== id) return;
      if (!data.unchanged) return apply(data.game);
      clockOffset = Date.parse(data.serverTime) - Date.now();
      if (game.opponentOnline !== data.opponentOnline) {
        game.opponentOnline = data.opponentOnline;
        renderPanel();
      }
    } catch { /* the banner already says so */ } finally {
      polling = false;
    }
  }

  function tick() {
    showClock();
    if (!stream) return;
    const now = Date.now();
    if (now - Math.max(stream.heardAt, stream.startedAt) > 35000) stream.attempt?.abort();
    if (now - stream.heardAt > (stream.heard ? 25000 : 3000) && now - lastPoll > 2000) poll();
  }

  // Phones pause pages in the background; catch up as soon as the page is back.
  function wake() {
    setNetwork();
    if (document.visibilityState !== 'visible' || !stream) return;
    stream.attempt?.abort();
    poll();
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('offline', setNetwork);

  async function loadHistory() {
    const owner = session;
    try {
      const { games } = await api('/api/games');
      if (session !== owner) return;
      past = games;
      renderPanel();
    } catch { /* the list is optional */ }
  }

  async function act(path, body) {
    if (busy) return;
    busy = true;
    $('lobbyMsg').textContent = '';
    $('quickButton').disabled = $('friendButton').disabled = true;
    try {
      watch((await api(path, body)).game);
      if (game?.status === 'waiting') $('onlineStatus').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      $('lobbyMsg').textContent = e.message;
    } finally {
      busy = false;
      $('quickButton').disabled = $('friendButton').disabled = false;
    }
  }

  async function click(r, c) {
    if (!myTurn() || busy) return;
    notice = '';
    if (selected && movesFromSquare(selected.r, selected.c).some((m) => m.r === r && m.c === c)) {
      busy = true;
      setMessage('Sending your move…');
      try {
        apply((await api(`/api/games/${game.id}/moves`, { from: selected, to: { r, c }, version: game.version })).game);
      } catch (e) {
        if (!e.network) try { apply((await api('/api/games/' + game.id)).game); } catch { /* keep the old board */ }
        notice = e.network ? 'Move not sent. Check your connection and tap the square again.' : e.message;
        redraw();
      } finally {
        busy = false;
      }
      return;
    }
    if (movesFromSquare(r, c).length) selected = { r, c };
    else if (!game.chain) {
      selected = null;
      if (game.board[r][c]?.color === game.yourColor && game.legalMoves[0]?.cap) notice = 'You must make the capture that takes the most pieces.';
    }
    render();
  }

  $('quickButton').onclick = () => {
    if (!session) return goToSignIn();
    $('lobbyExtra').replaceChildren();
    act('/api/games', { kind: 'quick' });
  };

  $('friendButton').onclick = () => {
    if (!session) return goToSignIn();
    if ($('lobbyExtra').childElementCount) return $('lobbyExtra').replaceChildren(); // second tap closes
    const code = el('input', { maxLength: 6, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false });
    const join = (event) => {
      event.preventDefault();
      act('/api/games/join', { code: code.value });
    };
    $('lobbyMsg').textContent = '';
    $('lobbyExtra').replaceChildren(
      button('Create an invite code', () => act('/api/games', { kind: 'invite' }), 'primary'),
      el('form', { onsubmit: join, className: 'stack' },
        el('label', {}, "Or enter your friend's code", code),
        el('button', { type: 'submit', textContent: 'Join game', className: 'btn' })));
    $('lobbyExtra').scrollIntoView({ block: 'nearest' });
  };

  async function joinInvited() {
    const code = pendingJoin;
    forgetJoin();
    if (game?.status === 'finished') leave();
    await act('/api/games/join', { code });
  }

  // A link opened in a tab that already has the game loaded.
  window.addEventListener('hashchange', () => {
    if (!readInvite()) return;
    showView('play');
    if (session) joinInvited();
    else renderPanel();
  });

  // close() puts a game that has ended away, so the board is free again.
  const close = () => { if (game && !LIVE.includes(game.status)) leave(); };

  // The menu's online entries. A game already being played comes first.
  function start(kind) { // Quick match and Play a friend: POST /api/games
    if (!session) return goToSignIn();
    if (game?.status === 'active') return;
    close();
    $('lobbyExtra').replaceChildren();
    act('/api/games', { kind });
  }
  function askCode() { // Join a game: POST /api/games/join, once the code is typed
    if (!session) return goToSignIn();
    if (game?.status === 'active') return;
    close();
    if (!$('lobbyExtra').childElementCount) $('friendButton').onclick();
    $('lobbyExtra').querySelector('input')?.focus();
  }
  async function sync() { // Play: GET /api/games/current
    if (!session) return;
    try { watch((await api('/api/games/current')).game); } catch (e) { $('lobbyMsg').textContent = e.message; }
  }
  window.dameOnline = { active, click, close, start, askCode, sync, render: renderBoard, status: () => game?.status ?? null };

  // account.js announces sign-in and sign-out of the server account.
  window.addEventListener('dame:session', async (event) => {
    closeStream();
    session = event.detail;
    past = [];
    unreachable = false;
    setNetwork();
    leave();
    $('lobbyExtra').replaceChildren();
    $('lobbyMsg').textContent = '';
    if (!session) return;
    loadHistory();
    if (returnToPlay || pendingJoin) {
      returnToPlay = false;
      showView('play');
    }
    try {
      const current = (await api('/api/games/current')).game; // resume after a refresh
      if (pendingJoin && current?.status !== 'active') return joinInvited();
      forgetJoin();
      watch(current);
    } catch (e) {
      $('lobbyMsg').textContent = e.message;
    }
  });

  setInterval(tick, 500);
  setNetwork();
  renderPanel();
  if (pendingJoin) showView('play');
})();
