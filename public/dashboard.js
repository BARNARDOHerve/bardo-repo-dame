// The dashboard: the signed-in player's rating, form, charts, games and leaderboard.
// Names come from other players, so everything is built as text, never as HTML.
(() => {
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const RESULT = { won: { letter: 'W', word: 'Won' }, lost: { letter: 'L', word: 'Lost' }, draw: { letter: 'D', word: 'Draw' } };
  const HOW = {
    captured: 'All pieces captured', blocked: 'No moves left', resigned: 'Resignation', timeout: 'Time ran out',
    repetition: 'Position repeated', 'twenty-five-moves': '25-move rule', 'sixteen-moves': '16-move limit',
    'five-moves': '5-move limit', agreed: 'Draw agreed',
  };
  let session = null, data = null, ticket = 0;
  let allGames = false, allPlayers = false, found = null; // found: a search of all players
  let result = '', color = '', panel = 'device', status = { status: null, myTurn: false };

  /* The rule cards slide from right to left. A copy follows the last one, so it never runs out. */
  const track = $('ruleTrack');
  for (const card of [...track.children]) {
    const copy = card.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    copy.classList.add('copy');
    copy.querySelector('button').tabIndex = -1;
    track.append(copy);
  }
  function slide(on) {
    $('ruleSlider').toggleAttribute('data-sliding', on);
    $('slideToggle').textContent = on ? 'Pause' : 'Play';
    $('slideToggle').setAttribute('aria-label', on ? 'Pause the sliding rule cards' : 'Slide the rule cards');
  }
  $('slideToggle').addEventListener('click', () => slide(!$('ruleSlider').hasAttribute('data-sliding')));
  // People who ask their device for less motion start with the cards still.
  slide(!matchMedia('(prefers-reduced-motion: reduce)').matches);

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }
  function shape(tag, attributes) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }
  const signed = (n) => (n > 0 ? '+' + n : String(n));
  const day = (at) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0) + '%';
  const ordinal = (n) => n + ({ one: 'st', two: 'nd', few: 'rd' }[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)] || 'th');

  function table(target, headings, rows) {
    target.replaceChildren(
      el('thead', {}, el('tr', {}, ...headings.map((h) => el('th', { scope: 'col', textContent: h })))),
      el('tbody', {}, ...rows));
  }

  /* Recent form: the last ten results as draughts pieces, oldest first. */
  function drawForm(games) {
    $('dashForm').replaceChildren(...games.slice(-10).map((g) => el('li', {
      className: 'chip ' + g.result, textContent: RESULT[g.result].letter, title: `${RESULT[g.result].word} against ${g.opponent}`,
    })));
    [...$('dashForm').children].forEach((chip) => chip.setAttribute('aria-label', chip.title));
  }

  /* Rating over time: one line, so no legend. The table beside it carries every value. */
  function drawRating(games, box, details, grid) {
    if (!box.clientWidth) return; // on a screen that is not showing
    details.hidden = games.length < 3;
    if (games.length < 3) {
      box.replaceChildren(el('p', { className: 'muted', textContent: 'The chart appears after 3 online games.' }));
      return;
    }
    const first = games[0];
    const points = [{ rating: first.rating - first.change, label: 'Before these games' },
      ...games.map((g) => ({ rating: g.rating, label: `${day(g.at)}, ${RESULT[g.result].word.toLowerCase()} against ${g.opponent} (${signed(g.change)})` }))];

    const width = Math.max(260, box.clientWidth), height = width > 500 ? 260 : 200, left = 44, right = 52, top = 14, bottom = 26;
    const low = Math.min(...points.map((p) => p.rating)), high = Math.max(...points.map((p) => p.rating));
    const step = [10, 20, 50, 100, 200, 500].find((s) => (high - low) / s <= 3) || 1000;
    const min = Math.floor(low / step) * step, max = Math.max(min + step, Math.ceil(high / step) * step);
    const x = (i) => left + (i * (width - left - right)) / (points.length - 1);
    const y = (v) => top + ((max - v) * (height - top - bottom)) / (max - min);

    const svg = shape('svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', 'aria-label': `Rating over your last ${games.length} games, now ${points.at(-1).rating}. Use the left and right arrow keys to read each game.` });
    svg.tabIndex = 0;
    for (let v = min; v <= max; v += step) {
      svg.append(shape('line', { class: 'grid', x1: left, x2: width - right, y1: y(v), y2: y(v) }));
      const tick = shape('text', { class: 'tick', x: left - 8, y: y(v) + 4, 'text-anchor': 'end' });
      tick.textContent = v;
      svg.append(tick);
    }
    for (const [i, anchor, text] of [[1, 'start', day(first.at)], [points.length - 1, 'end', day(games.at(-1).at)]]) {
      const tick = shape('text', { class: 'tick', x: anchor === 'start' ? left : x(i), y: height - 8, 'text-anchor': anchor });
      tick.textContent = text;
      svg.append(tick);
    }
    const cross = shape('line', { class: 'cross', y1: top, y2: height - bottom, x1: 0, x2: 0 });
    svg.append(cross, shape('polyline', { class: 'series', points: points.map((p, i) => `${x(i)},${y(p.rating)}`).join(' ') }));
    const end = points.length - 1;
    const marker = shape('circle', { class: 'marker', r: 5, cx: x(end), cy: y(points[end].rating) });
    const now = shape('text', { class: 'end-label', x: x(end) + 10, y: y(points[end].rating) + 5 });
    now.textContent = points[end].rating;
    svg.append(marker, now);

    const tip = el('p', { className: 'chart-tip', textContent: '' });
    tip.setAttribute('aria-live', 'polite');
    let at = end;
    const show = (i) => {
      at = Math.min(end, Math.max(0, i));
      cross.setAttribute('x1', x(at));
      cross.setAttribute('x2', x(at));
      cross.classList.add('on');
      marker.setAttribute('cx', x(at));
      marker.setAttribute('cy', y(points[at].rating));
      tip.textContent = `Rating ${points[at].rating}. ${points[at].label}`;
    };
    const rest = () => {
      at = end;
      cross.classList.remove('on');
      marker.setAttribute('cx', x(end));
      marker.setAttribute('cy', y(points[end].rating));
      tip.textContent = 'Touch or point at the chart to read a game.';
    };
    const nearest = (event) => {
      const bounds = svg.getBoundingClientRect();
      show(Math.round((((event.clientX - bounds.left) * width) / bounds.width - left) / ((width - left - right) / end)));
    };
    svg.addEventListener('pointermove', nearest);
    svg.addEventListener('pointerdown', nearest);
    svg.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') rest(); });
    svg.addEventListener('keydown', (event) => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!move) return;
      event.preventDefault();
      show(at + move);
    });
    rest();
    box.replaceChildren(svg, tip);

    table(grid, ['Date', 'Opponent', 'Rating'], [...games].reverse().map((g) => el('tr', {},
      el('td', { textContent: day(g.at) }), el('td', { textContent: g.opponent }), el('td', { className: 'num', textContent: g.rating }))));
  }

  /* Wins, draws and losses as one bar each for all games, as White and as Black. */
  function resultBar(label, record) {
    const bar = el('div', { className: 'bar' }, ...[['won', record.won], ['draw', record.drawn], ['lost', record.lost]]
      .filter(([, total]) => total)
      .map(([result, total]) => {
        const part = el('span', { className: result, title: `${RESULT[result].word}: ${total}` });
        part.style.flexGrow = total;
        return part;
      }));
    bar.setAttribute('aria-hidden', 'true');
    return el('div', { className: 'result-row' },
      el('p', {}, el('b', { textContent: label }), el('span', { className: 'muted', textContent: `${record.won} won, ${record.drawn} drawn, ${record.lost} lost` })),
      bar);
  }

  const initial = (name) => Array.from(name.trim())[0].toUpperCase();

  const side = (c) => (c === 'white' ? 'White' : 'Black');
  const box = (label, value, kind = '') => el('span', { className: 'box ' + kind }, el('small', { textContent: label }), el('b', { textContent: value }));
  function who(name) {
    const avatar = el('span', { className: 'avatar', textContent: initial(name) });
    avatar.setAttribute('aria-hidden', 'true');
    return el('p', { className: 'who' }, avatar, el('b', { textContent: name }));
  }

  // One of the latest matches, as a card in the sideways strip.
  function matchCard(g) {
    return el('li', { className: 'match-card' },
      el('p', { className: 'meta' }, el('span', { textContent: `${day(g.at)}, as ${side(g.color)}` }), el('span', { textContent: HOW[g.reason] })),
      who(data.player.name), who(g.opponent),
      el('div', { className: 'boxes' }, box('Result', RESULT[g.result].word, g.result), box('Change', signed(g.change)), box('Rating', g.rating)));
  }

  // One line of the full list.
  function gameRow(g) {
    const cell = (label, value, kind = '') => el('span', { className: 'cell ' + kind, textContent: value, title: label });
    return el('li', {},
      el('div', { className: 'names' }, el('small', { textContent: `${day(g.at)}, as ${side(g.color)}. ${HOW[g.reason]}` }),
        el('b', { textContent: g.opponent })),
      el('div', { className: 'cols' }, cell('Result', RESULT[g.result].word, g.result), cell('Rating change', signed(g.change)), cell('Rating after', g.rating)));
  }

  function playerRow(p) {
    const avatar = el('span', { className: 'avatar', textContent: initial(p.name) });
    avatar.setAttribute('aria-hidden', 'true');
    return el('li', { className: p.you ? 'you' : '' }, el('span', { className: 'rank', textContent: p.rank }), avatar,
      el('div', {}, el('b', { textContent: p.you ? `${p.name} (you)` : p.name }), el('small', { textContent: `${p.won} won of ${p.played}` })),
      el('span', { className: 'score', textContent: p.rating, title: 'Rating' }));
  }

  // "See all" opens a short list up.
  function list(target, toggle, found, limit, open, row, empty) {
    const shown = open ? found : found.slice(0, limit);
    $(target).replaceChildren(...shown.map(row), ...(!shown.length && empty ? [el('li', { className: 'muted empty', textContent: empty })] : []));
    $(toggle).hidden = found.length <= limit;
    $(toggle).textContent = open ? 'Show less' : 'See all';
    $(toggle).setAttribute('aria-expanded', String(open));
  }

  function renderLists() {
    if (!data) return;
    const games = [...data.games].reverse().filter((g) => (!result || g.result === result) && (!color || g.color === color));
    $('gameCount').textContent = games.length === 1 ? '1 game' : `${games.length} games`;
    list('dashGames', 'moreGames', games, 6, allGames, gameRow,
      data.games.length ? 'No game fits this filter.' : 'No online games yet. Start with a quick match.');
    const players = found ?? data.leaders;
    list('leaders', 'moreLeaders', players.map((p) => ({ ...p, rank: p.rank ?? '–' })), found ? players.length : 5, allPlayers, playerRow);
    $('leaders').hidden = !players.length;
    $('leadersEmpty').hidden = !!players.length;
    $('leadersEmpty').textContent = found ? 'No player has that name.' : 'No finished online games yet.';
  }

  // What the search beside "Top players" found; null brings the top players back.
  function showFound(players) {
    found = players;
    renderLists();
  }

  // The line that tells the last result, with a way to play again.
  function ticker() {
    const last = data?.games.at(-1);
    $('tickerText').textContent = last
      ? { won: `You beat ${last.opponent}.`, lost: `${last.opponent} beat you.`, draw: `You drew with ${last.opponent}.` }[last.result] + ` ${HOW[last.reason]}, ${day(last.at)}.`
      : session ? 'Your first online result will show here.' : 'Two players can share this screen without an account.';
    $('tickerPlay').textContent = last ? 'Play again' : 'Play';
  }

  // The card that says whether a game is waiting for you.
  function nowCard() {
    $('nowText').textContent = status.status === 'active' ? (status.myTurn ? 'It is your turn.' : 'Your opponent is thinking.')
      : status.status === 'waiting' ? 'Waiting for an opponent to join.' : 'No game in progress.';
    $('dashPlayLabel').textContent = inGame() ? 'Back to your game' : session ? 'Play a quick match' : 'Play now';
  }

  function showPanel(name) {
    panel = name;
    $('onlinePanel').hidden = name !== 'online';
    $('devicePanel').hidden = name !== 'device';
    $('tabOnline').setAttribute('aria-pressed', String(name === 'online'));
    $('tabDevice').setAttribute('aria-pressed', String(name === 'device'));
  }

  function render() {
    const { player, totals, streak, games } = data;
    const played = totals.played;
    $('profileName').textContent = player.name;
    $('dashRating').textContent = player.rating;
    $('dashRank').textContent = player.rank ? ordinal(player.rank) : '–';
    $('dashRanked').textContent = player.rank ? `of ${player.ranked} players` : 'Unranked';
    $('dashPeak').textContent = player.peak;
    $('dashStreak').textContent = !streak ? 'No online games yet. Play one to start your record.'
      : streak.length === 1 ? { won: 'You won your last game.', lost: 'You lost your last game.', draw: 'Your last game was a draw.' }[streak.result]
      : `${streak.length} ${{ won: 'wins', lost: 'losses', draw: 'draws' }[streak.result]} in a row.`;
    drawForm(games);

    for (const [id, value] of [['kpiPlayed', played], ['kpiWon', totals.won], ['kpiLost', totals.lost], ['kpiDrawn', totals.drawn],
      ['kpiRate', percent(totals.won, played)], ['kpiStreak', data.bestWinStreak]]) $(id).textContent = value;

    for (const card of ['ratingCard', 'resultsCard']) $(card).hidden = !played;

    $('resultBars').replaceChildren(resultBar('All games', totals), resultBar('As White', data.byColor.white), resultBar('As Black', data.byColor.black));
    $('endings').replaceChildren(...data.endings.map((e) => el('li', {}, el('span', { textContent: HOW[e.reason] }), el('b', { textContent: e.total }))));

    renderLists();
    ticker();

    const latest = games.slice(-6).reverse();
    $('matchStrip').replaceChildren(...latest.map(matchCard));
    $('matchSection').hidden = $('jumpMatch').hidden = !latest.length;
    $('jumpTop').hidden = !data.leaders.length;
    $('jumpRate').hidden = !played;
    $('jumpMatches').textContent = latest.length;
    $('jumpPlayers').textContent = data.leaders.length;
    $('jumpRating').textContent = player.rating;
  }

  const inGame = () => ['waiting', 'active'].includes(globalThis.dameOnline?.status());

  function layout() {
    for (const id of ['dashOnline', 'dashSide', 'dashStats', 'dashWallet']) $(id).hidden = !data;
    $('dashGuest').hidden = !!session;
    $('onlineGuest').hidden = !!session;
    if (!data) for (const id of ['matchSection', 'jumpMatch', 'jumpTop', 'jumpRate']) $(id).hidden = true;
    nowCard();
    ticker();
  }

  async function load() {
    layout();
    if (!session) return;
    const mine = ++ticket;
    $('dashMessage').textContent = data ? '' : 'Loading your games…';
    try {
      const res = await fetch('/api/dashboard', { headers: { Authorization: 'Bearer ' + session.token }, signal: AbortSignal.timeout?.(15000) });
      if (mine !== ticket) return;
      if (res.status === 401) return window.dispatchEvent(new CustomEvent('dame:expired'));
      if (!res.ok) throw new Error();
      data = await res.json();
      if (mine !== ticket) return;
      $('dashMessage').textContent = '';
      layout();
      render();
      window.dispatchEvent(new CustomEvent('dame:stats', { detail: data })); // for the side menu
      chart();
    } catch {
      if (mine === ticket) $('dashMessage').textContent = 'Could not load your dashboard. Check your connection and open this screen again.';
    }
  }

  const chart = () => data && drawRating(data.games, $('ratingChart'), $('ratingDetails'), $('ratingTable'));

  // Each way of playing has its own address.
  const ROUTE_OF = { quick: 'quick-match', friend: 'play-friend', code: 'join-game', screen: 'same-screen', computer: 'computer' };
  // The games played on this device. An online game in progress keeps the board.
  function local(against) {
    globalThis.dameOnline?.close();
    if (!setOpponent(against)) document.getElementById('lobbyMsg').textContent = 'Finish your online game first.';
  }
  const open = (route) => showView(route, { run: true });
  for (const control of document.querySelectorAll('[data-play]')) control.addEventListener('click', () => open(ROUTE_OF[control.dataset.play]));
  for (const id of ['dashPlay', 'tickerPlay']) {
    $(id).addEventListener('click', () => open(inGame() ? 'play' : session ? 'quick-match' : 'same-screen'));
  }
  $('bannerRules').addEventListener('click', () => open('how-to-play'));
  $('computerButton').addEventListener('click', () => open('computer'));

  function readRules() {
    const rules = document.querySelector('.rules');
    rules.open = true;
    rules.querySelector('summary').focus();
    rules.scrollIntoView({ block: 'nearest' });
  }

  // What each Play address does when the visitor asks for it, and the API it calls.
  const ACTIONS = {
    play: () => globalThis.dameOnline?.sync(), // GET /api/games/current
    'quick-match': () => globalThis.dameOnline?.start('quick'), // POST /api/games
    'play-friend': () => globalThis.dameOnline?.start('invite'), // POST /api/games
    'join-game': () => globalThis.dameOnline?.askCode(), // POST /api/games/join
    'how-to-play': readRules, // part of the page, no server call
  };

  $('tabOnline').addEventListener('click', () => showPanel('online'));
  $('tabDevice').addEventListener('click', () => showPanel('device'));
  for (const control of document.querySelectorAll('[data-result]')) {
    control.addEventListener('click', () => {
      result = control.dataset.result;
      for (const other of document.querySelectorAll('[data-result]')) other.setAttribute('aria-pressed', String(other === control));
      renderLists();
    });
  }
  $('colorFilter').addEventListener('change', (event) => { color = event.target.value; renderLists(); });

  $('moreGames').addEventListener('click', () => { allGames = !allGames; renderLists(); });
  $('moreLeaders').addEventListener('click', () => { allPlayers = !allPlayers; renderLists(); });

  window.addEventListener('dame:view', ({ detail: { view, route, run } }) => {
    if (view === 'stats') load();
    if (route === 'same-screen') local('screen'); // both run in the browser, no server call
    if (route === 'computer') local('computer');
    if (run) ACTIONS[route]?.();
  });
  let finished = false;
  window.addEventListener('dame:status', ({ detail }) => {
    status = detail;
    nowCard();
    const over = detail.status === 'finished';
    if (over && !finished) load(); // a game just ended: the numbers have changed
    finished = over;
  });
  window.addEventListener('dame:session', (event) => {
    session = event.detail;
    data = null;
    ticket++;
    found = null;
    $('topSearch').value = '';
    allGames = allPlayers = false;
    showPanel(session ? 'online' : 'device');
    $('dashMessage').textContent = '';
    load(); // the side menu shows these numbers on every screen
  });
  let width = 0;
  new ResizeObserver(([entry]) => {
    if (Math.abs(entry.contentRect.width - width) < 2) return;
    width = entry.contentRect.width;
    if (width) chart();
  }).observe($('ratingChart'));
  // The menu's own screens (pages.js) draw with the same parts.
  globalThis.dameParts = { el, gameRow, playerRow, drawRating, ordinal, showFound };
  load();
})();
