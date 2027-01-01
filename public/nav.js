// The side menu (open or slim, its counts, the balance and account at its foot)
// and the banner's note about who is looking. Loaded before account.js, which
// announces who is signed in.
(() => {
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const sidebar = $('sidebar');
  const KEY = 'dameMenu';
  const beside = matchMedia('(min-width: 1100px)'); // room to sit beside the page
  const roomy = matchMedia('(min-width: 1200px)'); // room to start open
  const guestPicture = $('bannerAvatar').innerHTML;
  let user = null;

  const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const isOpen = () => root.dataset.menu === 'open';
  // On narrower screens an open menu lies over the page and closes after use.
  const overlaid = () => !beside.matches;
  const initial = (name) => Array.from(name.trim())[0].toUpperCase();

  // The slim menu shows icons only, so each one gets its name as a tooltip.
  function tooltips() {
    for (const control of sidebar.querySelectorAll('.item, .join, .user')) {
      const label = control.querySelector('.label, .user-text b');
      control.title = isOpen() ? '' : label.textContent.trim();
    }
  }

  function setOpen(open) {
    root.dataset.menu = open ? 'open' : 'closed';
    for (const toggle of document.querySelectorAll('[data-menu-toggle]')) {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Collapse menu' : 'Expand menu');
    }
    $('scrim').hidden = !(open && overlaid());
    $('shell').inert = open && overlaid();
    tooltips();
    closeUserMenu();
  }

  function arrange() {
    setOpen(beside.matches && (saved() ? saved() === 'open' : roomy.matches));
  }

  function toggle() {
    const open = !isOpen();
    setOpen(open);
    if (!overlaid()) {
      try { localStorage.setItem(KEY, open ? 'open' : 'closed'); } catch { /* storage blocked */ }
    } else if (open) {
      sidebar.querySelector('[aria-current="page"], .item:not([hidden])')?.focus();
    }
  }

  const dismiss = () => { if (overlaid() && isOpen()) setOpen(false); };

  function closeUserMenu() {
    $('userMenu').hidden = true;
    $('userButton').setAttribute('aria-expanded', 'false');
  }

  // The account pop-up opens upwards from the foot of the menu, or beside the slim one.
  function openUserMenu() {
    const at = $('userButton').getBoundingClientRect();
    const menu = $('userMenu').style;
    menu.left = (isOpen() ? at.left : sidebar.getBoundingClientRect().right + 8) + 'px';
    menu.bottom = Math.max(8, root.clientHeight - (isOpen() ? at.top - 8 : at.bottom)) + 'px';
    $('userMenu').hidden = false;
    $('userButton').setAttribute('aria-expanded', 'true');
    $('userMenu').querySelector('button').focus();
  }

  for (const control of document.querySelectorAll('[data-menu-toggle]')) control.addEventListener('click', toggle);
  $('scrim').addEventListener('click', dismiss);
  beside.addEventListener('change', arrange);
  window.addEventListener('resize', closeUserMenu);

  // Close before the button's own action runs, so that action can move focus into the page.
  sidebar.addEventListener('click', (event) => {
    if (event.target.closest('.item, .brand, .join')) dismiss();
  }, true);

  $('userButton').addEventListener('click', () => {
    if ($('userMenu').hidden) openUserMenu();
    else closeUserMenu();
  });
  $('userMenu').addEventListener('click', (event) => {
    if (!event.target.closest('button')) return;
    closeUserMenu();
    dismiss();
  }, true);
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('#userMenu, #userButton')) closeUserMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('userMenu').hidden) {
      closeUserMenu();
      $('userButton').focus();
    } else if (overlaid() && isOpen()) {
      setOpen(false);
      [...document.querySelectorAll('[data-menu-toggle]')].find((t) => t.offsetParent)?.focus();
    }
  });

  // Sign in and Join now open the Profile screen on the matching form.
  function account(mode, field) {
    showView('account');
    $(mode).click();
    $(field).focus();
  }
  $('headerSignIn').addEventListener('click', () => account('modeLogin', 'serverEmail'));
  for (const id of ['headerJoin', 'inviteJoin']) $(id).addEventListener('click', () => account('modeRegister', 'serverName'));

  // The buttons at the top of the home page jump to a part of it.
  function goTo(id) {
    showView('home');
    requestAnimationFrame(() => $(id).closest('section, .card').scrollIntoView({ block: 'start' }));
  }
  for (const control of document.querySelectorAll('[data-jump]')) control.addEventListener('click', () => goTo(control.dataset.jump));

  function money(balance) {
    $('dashBalance').textContent = Number(balance).toLocaleString('en-US');
    tooltips();
  }

  // Who is looking, in the banner over every screen.
  function banner(note) {
    $('bannerName').textContent = user ? user.name : 'Guest';
    $('bannerNote').textContent = note ?? (user ? 'Signed in' : 'Not signed in');
    if (user) $('bannerAvatar').textContent = initial(user.name);
    else $('bannerAvatar').innerHTML = guestPicture;
    $('bannerUser').setAttribute('aria-label', user ? `Profile of ${user.name}` : 'Not signed in. Open the sign-in form');
  }

  function showUser() {
    const signedIn = !!user;
    $('navSearch').hidden = $('recordGroup').hidden = !signedIn;
    $('userButton').hidden = !signedIn;
    $('guestActions').hidden = signedIn;
    $('userName').textContent = signedIn ? user.name : '';
    $('userNote').textContent = signedIn ? 'Signed in' : '';
    $('userAvatar').textContent = $('menuAvatar').textContent = signedIn ? initial(user.name) : '';
    $('userButton').setAttribute('aria-label', signedIn ? `Account of ${user.name}` : 'Account');
    $('menuName').textContent = signedIn ? user.name : '';
    $('menuEmail').textContent = signedIn ? user.email : '';
    for (const id of ['countGames', 'countRank', 'countRating']) $(id).textContent = '';
    banner();
    tooltips();
    closeUserMenu();
  }

  window.addEventListener('dame:session', (event) => {
    user = event.detail?.user ?? null;
    showUser();
  });
  window.addEventListener('dame:stats', ({ detail: { player, totals, balance } }) => {
    if (!user) return;
    $('userNote').textContent = `Rating ${player.rating}`;
    $('countGames').textContent = totals.played || '';
    $('countRank').textContent = player.rank ? '#' + player.rank : '';
    $('countRating').textContent = player.rating;
    banner(player.rank ? `Rating ${player.rating}, rank ${player.rank} of ${player.ranked}` : `Rating ${player.rating}, unranked`);
    money(balance);
  });
  window.addEventListener('dame:balance', (event) => money(event.detail));
  window.addEventListener('dame:status', ({ detail }) => {
    $('countPlay').textContent = detail.myTurn ? 'Your turn' : { active: 'In game', waiting: 'Waiting' }[detail.status] ?? '';
    $('topDot').hidden = !detail.myTurn;
  });

  showUser();
  arrange();
})();
