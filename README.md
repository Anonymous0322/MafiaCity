# Mafia City — Telegram Mafia Mini App

Multiplayer Mafia for Telegram, built with the Next.js App Router and Supabase.

- Telegram `initData` is verified server-side against the bot token; the signed,
  HttpOnly session cookie is the only credential the client ever holds.
- Player profiles, lobbies, matches, events, statistics and rankings live in
  Postgres. Nothing is kept in process memory, so state survives restarts and
  works across multiple instances.
- Roles, night actions and votes are resolved on the server. A client can never
  see another player's role (until the game ends) and can never change an
  outcome.
- The interface is multilingual (uz / ru / en), mobile-first, and tested with a
  real browser at six viewports.

## Diagnosing a deployment

`/api/health` is the single source of truth. It touches the database and names
the exact problem instead of returning a generic error:

```sh
curl -s https://your-app.vercel.app/api/health | jq
```

| `status` | Meaning | Fix |
| --- | --- | --- |
| `healthy` | Everything is wired up. | — |
| `healthy_without_service_role_key` | The app can read, but the anon key has no table access. | Add `SUPABASE_SERVICE_ROLE_KEY`. |
| `degraded` + `misconfiguration` | A required environment variable is missing. | Read `misconfiguration`; it names the variable. |

### "The server is not fully configured" in the app

That message means the deployment has **no `SUPABASE_SERVICE_ROLE_KEY`**. Every
table is behind Row Level Security, so without a server-only key the app can
read nothing and every sign-in fails.

On Vercel: **Project → Settings → Environment Variables → add it for Production
(and Preview) → Redeploy.** Changing an environment variable always requires a
new deployment to take effect.

On Render: `render.yaml` already declares the variable; set its value in the
dashboard.

To confirm which build is live and whether the server is configured:

```sh
npm run test:config   # boots a healthy server, then one without the key,
                      # and asserts the failure is reported precisely
```

## Requirements

- Node.js `>=20.9 <23` and npm.
- A Telegram bot token from BotFather.
- A Supabase project with the schema applied.
- A strong `SESSION_SECRET`.

## Local development

```sh
npm ci
cp .env.example .env.local      # then fill in the values below
npm run db:migrate              # create tables, functions, indexes and RLS
npm run db:check                # prove read/write works against the live project
npm run dev
```

To authenticate from Telegram, expose the local server over HTTPS with a secure
tunnel, point the bot's Mini App URL at it, and open the Mini App from Telegram.
A normal browser or `localhost` has no trusted Telegram `initData`, so the app
shows the "open in Telegram" screen.

### Environment variables

| Variable | Where | Required | Purpose |
| --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | server | yes | Verifies `initData` (HMAC). |
| `TELEGRAM_BOT_USERNAME` | server | no | Informational. |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | client | yes | Link to the bot from the gate screen. |
| `SESSION_SECRET` | server | yes | Signs the session cookie (32+ random chars). |
| `SUPABASE_URL` | server | yes | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | server | yes | **Server-only.** Reads/writes the database. Every table is behind RLS, so the publishable key cannot access rows. |
| `NEXT_PUBLIC_SUPABASE_URL` | client | no | Realtime endpoint. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | client | no | Publishable key, used only to subscribe to lobby push channels. It has no table access. |
| `DATABASE_URL` / `SUPABASE_DB_PASSWORD` | scripts | for `db:migrate` | Direct Postgres connection used to apply `supabase/migrations`. |

Never prefix a secret with `NEXT_PUBLIC_`, and never commit `.env.local`.

## Database

Schema and transactional operations live in
[`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql).

### Table names are prefixed `mc_`

The Supabase project this app points at also holds tables from an **older,
unrelated application** (`lobbies`, `lobby_players`, `users`, `messages`,
`friends`, `friendships`, `room_messages`, `room_players` — some of them
contain rows). PostgREST on Supabase only exposes the `public` schema, so a
separate schema is not an option, and those tables are never dropped or altered.
Every table this project owns is therefore prefixed:

| Table | Purpose |
| --- | --- |
| `mc_players` | One row per verified Telegram user, with aggregate statistics and rating. |
| `mc_lobbies` | A room. `state` holds the authoritative live game document; `version` drives change detection. |
| `mc_lobby_members` | Seat assignment, alive flag, host flag and role. Survives an in-progress match. |
| `mc_games` | One row per started match — the source of truth for statistics. |
| `mc_game_players` | Role and outcome per player per game. `unique (game_id, player_id)` makes updates idempotent. |
| `mc_game_events` | Structured match log (`message_key` + `params`, translated on the client). |
| `mc_investigations` | Detective results, readable only by the owning player. |

If you ever remove the old tables, you can drop the `mc_` prefix; nothing in the
code hardcodes it beyond these names.

| Table | Purpose |
| --- | --- |

Atomic transitions are implemented as Postgres functions so a double tap, a
retried request or two racing devices cannot corrupt state:

- `join_lobby(id, player)` — one active lobby per player, capacity check, seat
  allocation, host re-assignment on leave.
- `leave_lobby(id, player)` — removes the seat or cancels an emptied lobby.
- `start_game(id, player, min)` — host-only, locks the row `FOR UPDATE`, refuses
  a short lobby or an already-started game, shuffles and assigns roles.
- `finish_game(id, winner, rounds)` — idempotent (`status = 'active'` guard), so
  statistics and rating can never be counted twice. Survival is read from the
  live lobby seat rather than `mc_game_players.is_alive`, which only ever held
  its column default.
- `cancel_game(id)` — abandoned matches award nothing.
- `mc_expire_lobbies()` — closes rooms nobody is playing in. Returns the ids it
  closed with a reason (`empty`, `idle`, `expired`).
- `mc_side_win_rates()` — the observed win rate per side, clamped to 25–75%.
  This is the `expected` value the rating model scores against.
- `leaderboard(limit, offset)` / `leaderboard_rank(player)` — deterministic
  ordering: `rating DESC, games_won DESC, games_played ASC, id ASC`. A player
  needs `mc_ranked_min_games()` (5) matches before they appear.

Every table has RLS **enabled and forced**, with all grants to `anon` and
`authenticated` revoked, so a leaked publishable key cannot read a lobby, a role
or a statistic from a browser.

### Rating

A side-aware Elo starting at 1000. A match is scored against the *expected*
result for the player's own side:

```
delta = (actual - expected) * K
```

- `expected` is the observed win rate of that side — mafia wins far less often
  than town, so a mafia win is worth roughly three times a town win.
- `K` decays with experience: **24 → 20 → 16** (`mc_rating_k`).

A single match therefore moves the rating by a few points, never the 24 points
the previous model awarded, and it can never shift more than 2%. Losing as town
hurts more than winning as town does, because town is the favoured side. The
rating never drops below 100, and a player stays out of the leaderboard until
they have 5 completed matches, so one lucky game cannot take a podium.

### Room lifecycle

Rooms used to survive their owner: create a room, close Telegram, and it sat
`waiting` forever — invisible to everyone but still locking the owner out of
creating a new one. There is no cron in this project, so the sweep rides on
lobby reads (`expireStaleLobbies()`, throttled to once per 30 s per process):

- no seated members → closed immediately;
- nobody seen for `mc_lobby_idle_seconds()` (60 s) → closed;
- a room that waited `mc_lobby_lifetime_seconds()` (600 s / 10 min) and never
  started → closed;
- a running match with everyone gone is closed through `cancel_game`, so the
  `mc_games` row is not left `active` forever.

Clients see the countdown (`roomExpiresIn` on `LobbyView`) and are sent home with
a notice if the room closes while they sit in it.

## Real-time updates

Lobby state is synchronised in two layers:

1. **Supabase Realtime** — the server broadcasts a small "lobby changed" ping on
   the shared `mafia-notify` channel (`lib/game/realtime-channel.ts`); clients
   subscribe to the same constant and filter on the `lobbyId` in the payload.
   One socket per tab instead of one per room. Both sides import the same
   constant, because an earlier version had the server on `mafia-notify` and the
   client on `lobby:<id>`, so nothing ever arrived and polling hid it.
2. **Version polling** — clients poll `/api/lobbies?id=…&since=<version>` every
   2.5 s and the server answers `304 Not Modified` when nothing changed.

`tests/realtime.mjs` proves the push path end to end against the live project —
if a broadcast stops arriving, that test fails.

The database is the only source of truth, so a missed broadcast costs latency
but never correctness. This works on serverless hosts where an in-process
WebSocket server is not possible.

## Project layout

```
app/
  page.tsx                 home: profile hero, create/join, public rooms
  lobby/[code]/page.tsx    dedicated lobby room
  game/[code]/page.tsx     the match
  profile/page.tsx         statistics and match history
  leaderboard/page.tsx     global ranking
  providers.tsx            Telegram SDK + auth + language context
  api/                     auth, lobbies, profile, leaderboard, health
components/
  ui.tsx                   avatars, top bar, cards, toasts
  use-lobby.ts             polling + realtime sync hook
lib/
  db/client.ts             server-only Supabase client
  db/repository.ts         all data access + projections
  game/rules.ts            pure, unit-tested game engine
  game/constants.ts        client-safe ruleset constants
  game/events.ts           event key catalogue
  i18n.ts                  uz / ru / en copy
  telegram.ts              initData verification + display-name resolution
supabase/migrations/       idempotent SQL schema
tests/                     unit, e2e and browser layout suites
```

## Verification

```sh
npm run verify          # lint + typecheck + 87 unit tests + secrets + SQL + build
npm run test:e2e        # boots `next start` and exercises the HTTP API
npm run test:layout     # measures quick-card / join-form in uz, ru, en
npm run test:navigation # create-room dialog → /lobby/<code> → leave → home
npm run test:profile    # nickname, avatar, rating explainer, dialog geometry
npm run test:game-screen# phase guide, countdown, role reveal, result banner
npm run test:gameplay   # 6 real players, real DB, one full match end to end
npm run test:realtime   # proves a broadcast reaches a real WebSocket client
npm run db:check        # live read/write verification against the project
npm run db:clean        # remove leftover test/demo rows (dry run without --yes)
npm run verify:full     # all of the above
```

`test:gameplay` signs real Telegram `initData` with the real bot token, creates
six players, runs a whole match (lobby → join → host start → night → day →
verdict) and asserts role secrecy, host authorisation, duplicate-vote
rejection, phase validation, the rating arithmetic, survival tracking, that a
one-match player stays unranked, and that the room sweep closes an abandoned
room. It needs a reachable database.

`test:game-screen` answers the question the match screen kept failing to answer:
for night, day, post-action, spectating and result states it asserts that the
player can see which phase it is, how long is left, whose turn it is and what
just happened — and that the phase and role animations actually replay.

`test:layout` drives the locally installed Chrome/Edge (override with
`CHROME_PATH`) and asserts that `.quick-card` and `.join-form` measure **the
same width in every language** at 320 / 360 / 390 / 430 / 768 / 1280 px, with no
page overflow and no clipped text.

## Node version

The project runs on Node 20 and 22. `@supabase/realtime-js` has no WebSocket
implementation on Node 20, so `ws` is installed and passed as the realtime
transport; `ws` and `pg` are listed in `serverExternalPackages` because the
server bundler otherwise mangles `Buffer` internals inside `ws`.

## Deploying

### Render

`render.yaml` configures the Node service, health check and all required
environment variables. Set `TELEGRAM_BOT_TOKEN`, `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` when prompted; `SESSION_SECRET` is generated.

### Vercel

Import the repository. Use Node 22, then add `TELEGRAM_BOT_TOKEN`,
`SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (all
server-only) plus `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` and
`NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

Apply the schema once with `npm run db:migrate`, then set the bot's Mini App URL
to the deployed HTTPS address.

## Ruleset

5–20 players. Roles are mafia, doctor, detective and citizen. Mafia count is 1
below 7 players, 2 at 7–9 and 3 from 10. One doctor and one detective always.

Night: mafia picks one target, the doctor protects one player (possibly
themselves), the detective investigates one. A split mafia vote kills nobody;
a protected target survives. Day: everyone votes; a strict plurality is
eliminated, a tie eliminates nobody. Mafia win when they equal the rest of the
table; the town wins when the last mafia dies.

Abandoned or cancelled matches award no win and no rating change — only matches
resolved through `finish_game` are counted, and only once.
