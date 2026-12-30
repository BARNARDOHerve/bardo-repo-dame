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
  function drawRating() {
    const box = $('ratingChart');
    if (!data || $('dashboardView').hidden) return;
    const games = data.games;
    $('ratingDetails').hidden = games.length < 3;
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

    table($('ratingTable'), ['Date', 'Opponent', 'Rating'], [...games].reverse().map((g) => el('tr', {},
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

  function render() {
    const { player, totals, streak, games, leaders } = data;
    const played = totals.played;
    $('dashPlayer').textContent = player.name;
    $('dashRating').textContent = player.rating;
    $('dashRank').textContent = player.rank ? `${ordinal(player.rank)} of ${player.ranked} players. Best rating ${player.peak}.` : 'Unranked until your first online game.';
    $('dashStreak').textContent = !streak ? 'No online games yet. Play one to start your record.'
      : streak.length === 1 ? { won: 'You won your last game.', lost: 'You lost your last game.', draw: 'Your last game was a draw.' }[streak.result]
      : `${streak.length} ${{ won: 'wins', lost: 'losses', draw: 'draws' }[streak.result]} in a row.`;
    drawForm(games);

    for (const [id, value] of [['kpiPlayed', played], ['kpiWon', totals.won], ['kpiLost', totals.lost], ['kpiDrawn', totals.drawn],
      ['kpiRate', percent(totals.won, played)], ['kpiStreak', data.bestWinStreak]]) $(id).textContent = value;

    for (const card of ['ratingCard', 'resultsCard', 'gamesCard']) $(card).hidden = !played;

    $('resultBars').replaceChildren(resultBar('All games', totals), resultBar('As White', data.byColor.white), resultBar('As Black', data.byColor.black));
    $('endings').replaceChildren(...data.endings.map((e) => el('li', {}, el('span', { textContent: HOW[e.reason] }), el('b', { textContent: e.total }))));

    table($('dashGames'), ['Opponent', 'Result', 'Rating'], games.slice(-10).reverse().map((g) => el('tr', {},
      el('td', {}, el('b', { textContent: g.opponent }), el('small', { textContent: `${day(g.at)}, as ${g.color === 'white' ? 'White' : 'Black'}. ${HOW[g.reason]}` })),
      el('td', {}, el('span', { className: 'tag ' + g.result, textContent: RESULT[g.result].word })),
      el('td', { className: 'num', textContent: signed(g.change) }))));

    table($('leaders'), ['Rank', 'Player', 'Rating'], leaders.map((p) => el('tr', { className: p.you ? 'you' : '' },
      el('td', { textContent: p.rank }),
      el('td', {}, el('b', { textContent: p.you ? `${p.name} (you)` : p.name }), el('small', { textContent: `${p.won} won of ${p.played}` })),
      el('td', { className: 'num', textContent: p.rating }))));
    $('leadersEmpty').hidden = !!leaders.length;
    $('leaders').hidden = !leaders.length;

    $('dashBalance').textContent = Number(data.balance).toLocaleString('en-US');
  }

  function layout() {
    const inGame = ['waiting', 'active'].includes(globalThis.dameOnline?.status());
    $('dashPlay').textContent = inGame ? 'Back to your game' : session ? 'Play a quick match' : 'Play now';
    $('dashOnline').hidden = !data;
    $('dashGuest').hidden = !!session;
    if (!session) $('dashPlayer').textContent = 'Playing as a guest';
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
      drawRating();
    } catch {
      if (mine === ticket) $('dashMessage').textContent = 'Could not load your dashboard. Check your connection and open this screen again.';
    }
  }

  $('dashPlay').addEventListener('click', () => {
    const status = globalThis.dameOnline?.status();
    showView('play');
    if (session && !['waiting', 'active'].includes(status)) $('quickButton').click();
  });

  window.addEventListener('dame:view', (event) => { if (event.detail === 'stats') load(); });
  window.addEventListener('dame:session', (event) => {
    session = event.detail;
    data = null;
    ticket++;
    $('dashMessage').textContent = '';
    if ($('dashboardView').hidden) layout();
    else load();
  });
  let width = 0;
  new ResizeObserver(([entry]) => {
    if (Math.abs(entry.contentRect.width - width) < 2) return;
    width = entry.contentRect.width;
    if (width) drawRating();
  }).observe($('ratingChart'));
  load();
})();
