# DAME — international draughts

A 10×10 draughts game for the browser, made with Rwanda in mind (RWF, MTN and Airtel mobile money). Play the computer, play two on one device, or play another person online with a rating and a leaderboard.

**Test money only.** Nothing here can move real money: deposits and withdrawals are simulated, go to a local IremboPay stand-in, or use the IremboPay sandbox. Online games are free: stakes, match settlement, payouts and identity checks (KYC) are not built. Do not put this demo on the public internet or use it for real gambling or payments.

**Contents:** [What you need](#what-you-need) · [Run it on your computer](#run-it-on-your-computer) · [Settings](#settings) · [Commands](#commands) · [If something goes wrong](#if-something-goes-wrong) · [Game rules](#game-rules) · [Online play](#online-play-rules) · [Accounts, ratings and money](#accounts-ratings-and-money-rules) · [Rules for working on the code](#rules-for-working-on-the-code) · [How it works](#how-it-works)

## What you need

| You need | Why |
|---|---|
| [Node.js](https://nodejs.org) 22.9 or newer (tried on 24.15) | runs the server; `npm` comes with it |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/), installed and running | runs the database (a local Supabase stack) |
| [Git](https://git-scm.com) | to get the code |
| An internet connection the first time | to download the packages and the database images |
| A current web browser | to play |

You do not need a Supabase account, an IremboPay account or any key. The Supabase command line tool is installed with the project's packages.

## Run it on your computer

The commands are for Windows PowerShell. On macOS or Linux, use `cp` instead of `Copy-Item`.

**1. Get the code**

```powershell
git clone https://github.com/BARNARDOHerve/bardo-repo-dame.git
cd bardo-repo-dame
```

**2. Install the packages**

```powershell
npm install
```

**3. Make your settings file.** The example values work as they are for local use.

```powershell
Copy-Item .env.example .env
```

**4. Start the database.** Start Docker Desktop first. The first run downloads the database images, so it takes a while.

```powershell
npm run db:start
```

**5. Start the app**

```powershell
npm start
```

**6. Open it.** Go to http://127.0.0.1:10965. The server prints the address it chose: it takes the first free port from 10965 to 10970.

The database tables are created when the app starts. To play online, choose **Join now** and register with a name, an email address and a password of at least 10 characters. No email is sent.

**To stop:** press `Ctrl+C` to stop the app, then `npm run db:stop` to stop the database. Your data is kept. Next time, you only need `npm run db:start` and `npm start`.

### Check that it works

1. Open http://127.0.0.1:10965/api/health. It should answer with `"ok": true`.
2. Choose **Play the computer** and move a piece. No account is needed.
3. Use two browser tabs with two accounts, choose **Quick match** in both, and play a move.
4. On **Profile**, simulate an MTN deposit of 1000 RWF, then an Airtel withdrawal of 400 RWF. The balance should be 600.
5. Run `npm test`.

## Settings

Settings live in `.env`, which is never committed. Restart the app after changing it.

| Name | Value in the example | What it does |
|---|---|---|
| `DATABASE_URL` | the local Supabase database | where the data is kept; any PostgreSQL 14 or newer works for running the app |
| `PAYMENT_MODE` | `mock` | only `mock` is accepted; the server refuses to start otherwise |
| `IREMBOPAY_MODE` | `simulator` | `off`, `simulator` (local stand-in) or `sandbox`; there is no live mode |
| `DAME_TURN_SECONDS` | `60` | time for each turn online |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets other devices on your network connect |
| `PORT` | not set | insists on one port instead of 10965 to 10970 |
| `IREMBOPAY_SECRET_KEY`, `IREMBOPAY_PAYMENT_ACCOUNT`, `IREMBOPAY_PRODUCT_CODE`, `IREMBOPAY_API_VERSION` | not set | only for `sandbox`; see [IremboPay deposits](#irembopay-deposits) |

## Commands

| Command | What it does |
|---|---|
| `npm start` | runs the app |
| `npm run db:start` / `npm run db:stop` | starts or stops the database |
| `npm test` | runs the tests; the local database must be running, and they use their own `dame_test` databases |
| `npm run pay:test` | tries the IremboPay calls on their own |

The database browser (Supabase Studio) is at http://127.0.0.1:54323 while the database runs.

## If something goes wrong

| What you see | What to do |
|---|---|
| `npm run db:start` cannot reach Docker | start Docker Desktop, wait until it says it is running, and try again |
| The app stops with `ECONNREFUSED` and port `54322` | the database is not running: `npm run db:start` |
| `Port 10965 is busy` | nothing to do: the app takes the next port and prints its address |
| `IremboPay sandbox mode needs ...` | add the values it names to `.env`, or set `IREMBOPAY_MODE=simulator` |
| You are signed out, or device scores are empty | you opened a different address or port; the browser keeps these per address |
| A phone on the same Wi-Fi cannot connect | set `HOST=0.0.0.0`, restart, use the "On the same network" address, and allow Node.js in the Windows firewall |

## Game rules

International draughts, following the [FMJD Official Rules](https://fmjd.org/docs/Annex_1.pdf) (Annex 1). The same rules apply against the computer, on one screen and online.

**Board and start**
- The board is 10×10. Only the dark squares are used.
- Each player has 20 pieces. White moves first. Players take turns.

**Moving**
- A man moves one square diagonally forward onto an empty square.
- A King moves any distance along a diagonal, as long as the way is clear.

**Capturing**
- Capturing is compulsory.
- A man captures by jumping over a neighbouring opposing piece onto the empty square behind it, forward or backward.
- A King captures a piece at a distance along a diagonal and may stop on an empty square beyond it.
- A capture that can go on must go on. You make it one jump at a time.
- You must take as many pieces as you can. A King counts the same as a man. If several moves take the most, choose any of them.
- Captured pieces leave the board when the turn ends. A piece cannot be jumped twice.

**Kings**
- A man becomes a King only if its move **ends** on the far row. Passing through that row during a capture does not crown it.

**Winning**
- You win when your opponent has no pieces left or cannot move.
- Online, you also win if your opponent runs out of time or resigns.

**Draws**
- The same position comes up three times with the same player to move.
- 25 moves each with only Kings moving and nothing captured.
- Three pieces, at least one a King, against a lone King: 16 moves each.
- One or two pieces, at least one a King, against a lone King: 5 moves each.
- If a capture during a 16-move count leaves two pieces or fewer, whichever limit runs out first applies (our reading of articles 6.3 and 6.4).
- Online, by agreement (see below).

The rules are written in `public/rules.js` and checked by `test/rules.test.js`, including the published move counts for the starting position.

## Online play rules

Sign in, then choose **Quick match** or **Play a friend**. For a friend, one player makes a 6-character code and sends the code or invite link, and the other joins. To try it alone, use two browser tabs with two accounts.

- The server keeps each board and checks every move. Colours are given at random.
- You can have one game at a time. A game still waiting for an opponent is cancelled after 10 minutes.
- Each turn has 60 seconds. Running out loses the game, and so does leaving and not coming back.
- You can resign at any time.
- Either player can offer a draw, and the game is drawn if the other accepts. Making a move instead turns the offer down. You can offer once per move you make.
- A refresh keeps you signed in (in that tab) and returns you to your game. Moves are saved.

Not built: rematch, tournaments and detection of computer help.

## Accounts, ratings and money rules

**Accounts**
- A name of 2 to 80 characters, an email address, and a password of 10 to 72 characters.
- A sign-in lasts 12 hours, and only in the browser tab where you signed in.
- After 10 wrong passwords, sign-in for that address waits 15 minutes. One network can register 20 accounts an hour.

**Ratings**
- Ratings are Elo, starting at 1200. One game moves a rating by at most 32.
- Only finished online games count. Games against the computer or on one screen do not.

**Test money**
- One mock payment is 1 to 1,000,000 RWF. You cannot withdraw more than your balance.
- DAME never asks for a card number, bank account number or payment password.
- The **Prize calculator** is only an illustration (a 2% commission). No money is staked or paid out on games.

## Rules for working on the code

- **The server decides.** Game rules live only in `public/rules.js`, shared by the browser and the server. Change them there, and add a test.
- **Nothing from other sites.** The content security policy blocks outside scripts, styles, fonts and pictures, and inline scripts and style attributes.
- **Every new table** in `schema.sql` needs `ENABLE ROW LEVEL SECURITY`, or it may be readable through Supabase's REST API.
- **No secrets in the code.** Keys go in `.env`, which Git ignores.
- **No real money.** Do not add a live payment mode without the items under [Design and limits](#design-and-limits).
- **Payment providers** are listed in `public/providers.js`; the list in `schema.sql` must match.
- **Banner pictures** need the artists' permission.
- **Run `npm test`** before committing.

## How it works

### Dashboard
Signed-in players see their rating, rank, last 10 results, a rating chart, results by colour, how games ended, recent games, a leaderboard and the test wallet. Everything is worked out from finished online games (`stats.js`). Every request reads all finished games, which is fine for a sandbox and should be cached before it has many players. Nothing stops two accounts from trading wins to inflate a rating. Guests see only the games played on their own device.

### Menu addresses and their APIs
Each entry in the side menu has its own address. Opening one calls:

| Menu entry | Address | API |
|---|---|---|
| Home | `#home` | `GET /api/dashboard` |
| Play | `#play` | `GET /api/games/current` |
| Search players | `#players` | `GET /api/players?q=` |
| How to play | `#how-to-play` | none: the rules are part of the page |
| Quick match | `#quick-match` | `POST /api/games` with `kind: quick` |
| Play a friend | `#play-friend` | `POST /api/games` with `kind: invite` |
| Join a game | `#join-game` | `POST /api/games/join`, once a code is typed |
| Play the computer | `#computer` | none: the game and the computer run in the browser |
| Same screen | `#same-screen` | none: the game runs in the browser |
| My games | `#my-games` | `GET /api/games` |
| Top players | `#top-players` | `GET /api/leaderboard` |
| Rating | `#rating` | `GET /api/rating` |
| Profile | `#profile` | `GET /api/profile`, and `GET /api/wallet` for the test wallet |

Going Back to an address only shows the screen; it never starts another game.

### Playing the computer
You play White; the computer plays Black at Easy, Medium or Hard. It runs in the browser (`public/ai.js`, in a worker), works without an account and does not change your rating. The game is saved on the device, apart from the two-player game.

### Games saved on the device
The two-players-on-one-device game is saved in the browser, so a reload does not lose it. Browser storage belongs to one address: changing the port or host starts with empty device stats and signs you out, while accounts and online games stay in the database.

### Live updates
If a network or proxy holds back the live stream, the page asks the server every 2 seconds instead, and an unchanged board answers in under 100 bytes. Live updates assume one server process.

### Screens
One page serves phones, tablets, laptops and monitors. A dark side menu holds the navigation, with the balance and account at its foot; on upright phones it slides in from the banner's menu button. Each screen has a banner with its name and the player, only the middle scrolls, and the footer stays put (sideways phones hide it to give the board room). The board is sized to the screen. No fonts or scripts are loaded from other sites.

### Banner pictures
The pictures in `public/art/culture/` show Rwandan culture and change with the screen. They were supplied by the project owner, who has the artists' permission to use them; some are signed Banza. They are not covered by any licence on the code.

## Playing from other devices
- **Same Wi-Fi:** set `HOST=0.0.0.0` in `.env`, restart, and open the "On the same network" address the server prints. If Windows asks about Node.js, allow it on private networks. This is plain HTTP, so use a network you trust.
- **Mobile data or another network:** not reachable yet. The server must be on the internet over HTTPS, through a tunnel or a host. This repository does not set one up.

Supabase's local ports are published on all network interfaces and use well-known default keys, so do not run the database on an untrusted network.

## Payment methods
The dropdown lists mobile money (MTN, Airtel), banks (I&M, Bank of Kigali, Ecobank, BPR, Equity, GT Bank) and cards (Mastercard, Visa, American Express). All of them work with the simulated deposit and withdrawal. Only mobile money can be tried with the IremboPay stand-in.

Repeating a mock payment call with the same idempotency key returns the same transaction; reusing the key with different values returns 409.

## IremboPay deposits
Flow: create an invoice, send the MTN or Airtel prompt, then credit the wallet when a correctly signed callback says the invoice is paid. The status check also asks IremboPay directly, so a lost callback is recovered; checks on one payment are spaced 4, 8, 16 and then 30 seconds apart to stay within IremboPay's rate limit. A request left unpaid is marked failed after 16 minutes, the next time its status is checked.

| Simulator number | Result |
|---|---|
| 0781234567 (MTN), 0731234567 (Airtel) | paid, callback sent |
| 0781111111 (simulator only) | paid, callback lost; press Refresh |
| 0780123456 (MTN), 0730123456 (Airtel), IremboPay's failure numbers | never paid |
| any other number on the right network | never paid |

**Try the payment calls on their own:** `npm run pay:test` creates an invoice, sends the mobile money request and checks the status for each of IremboPay's four test numbers, using the sandbox if the three values are in `.env` and the stand-in if not. IremboPay has no self-registration: ask for a test account at irembopay@irembo.com.

**Switching to the real sandbox:** set `IREMBOPAY_MODE=sandbox` and the three `IREMBOPAY_` values from `.env.example`, then restart. IremboPay cannot reach a server on localhost, so without a public HTTPS address the callback will not arrive and payments are confirmed by the status check. For callbacks, register `https://YOUR-ADDRESS/api/webhooks/irembopay` in the IremboPay portal.

**Checked against the real sandbox with a made-up key:** error answers are `{ success: false, message, errors: [{ code, field, detail }] }`, and the push request is a POST.

**Unconfirmed until tried with real test keys:** successful answers, a real callback, what a failed or ignored prompt looks like, and the API version (the endpoint pages say 2, the integration guide says 1; set `IREMBOPAY_API_VERSION` if 2 is refused).

**Not built:** IremboPay's inline payment widget (`inline.js`, which also takes cards) and batch or updated invoices. The mobile money push above needs none of them. Payouts to players are not in these docs.

## Design and limits
- Passwords are hashed with bcrypt; sessions use random tokens and only hashes are stored.
- Ledger entries are immutable and paired; a per-user advisory transaction lock prevents concurrent overspending.
- Mock deposits mint simulated funds against `mock_cash`; this is not a real settlement ledger.
- The phone number typed for an IremboPay deposit is sent to IremboPay and not stored. No payment credentials are collected.
- Sign-in and registration attempts are limited in memory. There is no email verification, password reset, CSRF or session hardening, monitoring, backup, migration management or production deployment setup. Public deployment requires these and a full security review.
- Not yet built: payouts and refunds, a scheduled reconciliation job, a limit on payment requests per user, and regulated gaming controls.
- Remove the mock deposit route before any real money is involved: it creates balance from nothing.
- Real money needs legal classification and written approvals, merchant contracts, KYC/AML controls and security testing. Do not simply change an environment variable to enable payments; the server rejects non-mock mode.
