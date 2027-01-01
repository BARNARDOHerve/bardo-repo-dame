// The menu's own screens. Each one asks its own API when it opens.
// Names come from other players, so everything is built as text, never as HTML.
(() => {
  const $ = (id) => document.getElementById(id);
  const { el, gameRow, playerRow, drawRating, ordinal, showFound } = globalThis.dameParts;
  let session = null, view = document.body.dataset.view, ticket = 0, typing = null;
  let games = [], rated = [], result = '', color = '', board = null; // board: the last top players

  async function ask(url) {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + session.token }, signal: AbortSignal.timeout?.(15000) });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('dame:expired'));
    if (!res.ok) throw new Error();
    return res.json();
  }

  function fill(id, players) {
    $(id).replaceChildren(...players.map((p) => playerRow({ ...p, rank: p.rank ?? '–' })));
    $(id).hidden = !players.length;
  }

  function drawGames() {
    const found = games.filter((g) => (!result || g.result === result) && (!color || g.color === color));
    $('gamesNote').textContent = found.length === 1 ? '1 game' : `${found.length} games`;
    $('gamesList').replaceChildren(...found.map(gameRow), ...(found.length ? [] : [el('li', {
      className: 'muted empty', textContent: games.length ? 'No game fits this filter.' : 'No online games yet. Start with a quick match.',
    })]));
  }

  function drawBoardList() {
    if (!board) return;
    const { leaders, ranked } = board;
    fill('leadersList', leaders);
    $('leadersNote').textContent = !ranked ? 'No finished online games yet.' : ranked === 1 ? '1 ranked player' : `${ranked} ranked players`;
  }

  // A search box that looks through every player, a moment after the typing stops.
  // show(players) gets what was found, or null once the box is emptied.
  function searchBox(input, show, failed) {
    let wait = null, asked = 0;
    $(input).addEventListener('input', () => {
      clearTimeout(wait);
      const mine = ++asked, q = $(input).value.trim();
      if (!q) return show(null);
      wait = setTimeout(async () => {
        try {
          const { players } = await ask('/api/players?q=' + encodeURIComponent(q));
          if (mine === asked) show(players);
        } catch {
          if (mine === asked) failed();
        }
      }, 300);
    });
  }

  const chart = () => drawRating(rated, $('ratingPageChart'), $('ratingPageDetails'), $('ratingPageTable'));

  // For each screen: the API it calls, where problems are told, and how the answer is shown.
  const SCREENS = {
    games: {
      url: () => '/api/games', note: 'gamesNote',
      show: (data) => {
        games = data.games.map((g) => ({ ...g, at: g.finishedAt }));
        drawGames();
      },
    },
    leaders: {
      url: () => '/api/leaderboard', note: 'leadersNote',
      show: (data) => {
        board = data;
        if (!$('leadersSearch').value.trim()) drawBoardList();
      },
    },
    rating: {
      url: () => '/api/rating', note: 'ratingNote',
      show: ({ player, games: history }) => {
        rated = history;
        $('ratingNote').textContent = '';
        $('myRating').textContent = player.rating;
        $('myPeak').textContent = player.peak;
        $('myRank').textContent = player.rank ? ordinal(player.rank) : '–';
        $('myRanked').textContent = player.rank ? `of ${player.ranked} players` : 'Unranked';
        chart();
      },
    },
    players: {
      url: () => {
        const q = $('playerQuery').value.trim();
        return q && '/api/players?q=' + encodeURIComponent(q);
      },
      note: 'playersNote',
      show: ({ players }) => {
        fill('playerResults', players);
        $('playersNote').textContent = !players.length ? 'No player has that name.' : players.length === 1 ? '1 player' : `${players.length} players`;
      },
    },
    account: {
      url: () => '/api/profile', note: 'profileInfo',
      show: ({ email, memberSince }) => {
        const since = new Date(memberSince).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        $('profileInfo').textContent = `${email}, member since ${since}`;
      },
    },
  };

  async function load() {
    const screen = SCREENS[view];
    if (!screen || !session) return;
    const mine = ++ticket;
    const url = screen.url();
    if (!url) {
      $('playerResults').hidden = true;
      $('playersNote').textContent = 'Type part of a name.';
      return;
    }
    try {
      const data = await ask(url);
      if (mine === ticket) screen.show(data);
    } catch {
      if (mine === ticket) $(screen.note).textContent = 'Could not load this. Check your connection and open the screen again.';
    }
  }

  function clear() {
    games = [];
    rated = [];
    board = null;
    $('leadersSearch').value = '';
    ticket++;
    for (const id of ['gamesList', 'leadersList', 'playerResults', 'ratingPageChart']) $(id).replaceChildren();
    for (const id of ['gamesNote', 'leadersNote', 'ratingNote', 'profileInfo']) $(id).textContent = '';
    for (const id of ['myRating', 'myRank', 'myPeak']) $(id).textContent = '–';
    $('playerQuery').value = '';
    $('playersNote').textContent = 'Type part of a name.';
    $('playerResults').hidden = $('leadersList').hidden = true;
  }

  function who() {
    for (const node of document.querySelectorAll('[data-guest]')) node.hidden = !!session;
    for (const node of document.querySelectorAll('[data-member]')) node.hidden = !session;
  }

  window.addEventListener('dame:session', (event) => {
    session = event.detail;
    clear();
    who();
    load();
  });
  window.addEventListener('dame:view', ({ detail }) => {
    view = detail.view;
    load();
    if (view === 'players' && detail.run && session) $('playerQuery').focus();
  });

  // Wait for a pause in the typing before asking.
  $('playerQuery').addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(load, 300);
  });
  const trouble = 'Could not search. Check your connection and try again.';
  searchBox('topSearch', showFound, () => { $('leadersEmpty').textContent = trouble; $('leadersEmpty').hidden = false; });
  searchBox('leadersSearch', (players) => {
    if (!players) return drawBoardList();
    fill('leadersList', players);
    $('leadersNote').textContent = !players.length ? 'No player has that name.' : players.length === 1 ? '1 player' : `${players.length} players`;
  }, () => { $('leadersNote').textContent = trouble; });

  for (const control of document.querySelectorAll('[data-games-result]')) {
    control.addEventListener('click', () => {
      result = control.dataset.gamesResult;
      for (const other of document.querySelectorAll('[data-games-result]')) other.setAttribute('aria-pressed', String(other === control));
      drawGames();
    });
  }
  $('gamesColor').addEventListener('change', (event) => { color = event.target.value; drawGames(); });

  let width = 0;
  new ResizeObserver(([entry]) => {
    if (Math.abs(entry.contentRect.width - width) < 2) return;
    width = entry.contentRect.width;
    if (width && rated.length) chart();
  }).observe($('ratingPageChart'));

  who();
})();
