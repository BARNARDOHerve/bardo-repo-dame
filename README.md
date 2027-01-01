# DAME backend — local sandbox

This project preserves the original local checkers prototype and adds a separate server account and mock wallet. It cannot move real money: deposits are mocked, run against a local IremboPay simulator, or use the IremboPay sandbox. Prize calculations in the original page remain local demonstrations. Online two-player games are free: stakes, match settlement, payouts and KYC are not implemented. Do not expose this demo publicly or use it for real gambling/payment operations.

## Requirements
- Node.js 22.9+
- Docker Desktop, running (the database is a local Supabase stack)
- npm dependencies (internet or preinstalled package cache)

## Start
```powershell
npm install
Copy-Item .env.example .env
npm run db:start
npm start
```
Open http://127.0.0.1:10965. The pages and the API share one port: the first free one from 10965 to 10970 (the server prints which), or the one set in `PORT`. The server listens only on localhost unless `HOST` says otherwise. Schema is applied on startup. Supabase Studio (the database browser) is at http://127.0.0.1:54323. Stop the database with `npm run db:stop`; data is kept.

The two-players-on-one-device game is saved in the browser, so a reload does not lose it. Browser storage belongs to one address: changing the port or host starts with empty device stats and signs you out, while accounts and online games stay in the database.

Supabase's local ports are published on all network interfaces and use well-known default keys, so do not run it on an untrusted network.

Every new table in `schema.sql` needs `ENABLE ROW LEVEL SECURITY`, or it may be readable through Supabase's REST API.

Plain PostgreSQL 14+ also works: set `DATABASE_URL` in `.env` to that database.

## Test
Register with a new email and a password of at least 10 characters. Simulate an MTN deposit of 1000 RWF, then Airtel withdrawal of 400 RWF; balance should be 600. A withdrawal exceeding balance should fail. Repeated API calls with the same idempotency key return the same transaction; reusing the key with different parameters returns 409. Use the same account after logout/login to see persistent history.

## Rules
International draughts, following the [FMJD Official Rules](https://fmjd.org/docs/Annex_1.pdf) (Annex 1): a 10×10 board, 20 pieces each, White moves first, men capture forward and backward, Kings fly along diagonals, and the capture taking the most pieces is compulsory. A man is crowned only if its move ends on the far row. Draws follow article 6: threefold repetition, 25 moves each with only Kings moving, 16 moves each for three pieces against a lone King, and 5 moves each for one or two against a lone King. If a capture during a 16-move count leaves two pieces or fewer, whichever limit runs out first applies (our reading of 6.3 and 6.4). Online, either player can also offer a draw, and the game is drawn if the other accepts. Making a move instead turns the offer down, and each player can offer once per move they make.

The rules are in `public/rules.js`; `test/rules.test.js` checks them, including the published move counts for the starting position.

## Dashboard
Signed-in players see their rating, rank, last 10 results, a rating chart, results by colour, how games ended, recent games, a leaderboard and the test wallet. Everything is worked out from finished online games (`stats.js`): ratings are Elo, starting at 1200, and one game moves them by at most 32. Every request reads all finished games, which is fine for a sandbox and should be cached before it has many players. Nothing stops two accounts from trading wins to inflate a rating. Guests see only the games played on their own device.

## Menu addresses and their APIs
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

## Playing the computer
You play White; the computer plays Black at Easy, Medium or Hard. It runs in the browser (`public/ai.js`, in a worker), works without an account and does not change your rating. The game is saved on the device, apart from the two-player game.

## Payment methods
The dropdown lists mobile money (MTN, Airtel), banks (I&M, Bank of Kigali, Ecobank, BPR, Equity, GT Bank) and cards (Mastercard, Visa, American Express), from `public/providers.js`. All of them work with the simulated deposit and withdrawal. Only mobile money can be tried with the IremboPay stand-in; DAME never asks for a card or bank account number.

## Mobile data
Not reachable over mobile data yet: the app has no public https address. It is ready for one: if a network or tunnel holds back the live stream, the page polls, and an unchanged board answers in under 100 bytes.

## Online play
Sign in on the **Profile** screen, open **Play**, then choose **Quick match** or **Play a friend** (one player creates a 6-character code and sends the code or invite link, the other joins). To try it alone, use two browser tabs with two accounts.

- The server keeps each board and checks every move. The rules live in `public/rules.js`, shared with local play.
- Each turn has 60 seconds (`DAME_TURN_SECONDS`); running out loses the game. A player who leaves loses the same way.
- A refresh keeps you signed in (in that browser tab) and returns you to your game. Moves are saved in `game_moves`.
- If a network or proxy holds back the live stream, the page asks the server every 2 seconds instead.
- Live updates assume one server process.
- Not built: rematch, tournaments, engine-assistance detection.

## Banner pictures

The pictures in `public/art/culture/` show Rwandan culture and change with the screen. They were supplied by the project owner, who has the artists' permission to use them; some are signed Banza. They are not covered by any licence on the code.

## Screens
One page serves phones, tablets, laptops and monitors. A dark side menu holds the navigation, with the balance and account at its foot; on upright phones it slides in from the banner's menu button. Each screen has a banner with its name and the player, only the middle scrolls, and the footer stays put (sideways phones hide it to give the board room). The board is sized to the screen. No fonts or scripts are loaded from other sites.

## Playing from other devices
- **Same Wi-Fi:** set `HOST=0.0.0.0` in `.env`, restart, and open the "On the same network" address the server prints. If Windows asks about Node.js, allow it on private networks. This is plain HTTP, so use a network you trust.
- **Mobile data or another network:** the server must be reachable from the internet over HTTPS, through a tunnel or a host. This repository does not set one up.

Login attempts and registrations are rate limited. Test money is still the only money.

## IremboPay deposits
`IREMBOPAY_MODE` in `.env` is `off`, `simulator` or `sandbox`. There is no live mode.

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

**Run the tests** (database running): `npm test`. They recreate a separate `dame_test` database.

## Design and limits
- Passwords hashed with bcrypt; sessions use random tokens and only hashes are stored. The page keeps the token for that browser tab only (session storage).
- Ledger entries are immutable and paired; a per-user advisory transaction lock prevents concurrent overspending.
- Mock deposits mint simulated funds against `mock_cash`; this is not a real settlement ledger.
- The phone number typed for an IremboPay deposit is sent to IremboPay and not stored. No payment credentials are collected.
- No email verification, password reset, rate limiting, CSRF/session hardening, monitoring, backup, migration management or production deployment configuration. Public deployment requires these and a full security review.
- Not yet implemented: payouts and refunds, a scheduled reconciliation job, a limit on payment requests per user, and regulated gaming controls.
- Remove the mock deposit route before any real money is involved: it creates balance from nothing.
- Production requires legal classification and written approvals, merchant contracts, KYC/AML controls and security testing. Do not simply change an environment variable to enable payments; the server rejects non-mock mode.
