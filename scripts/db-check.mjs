/**
 * End-to-end database verification: proves the schema exists and that real
 * INSERT / SELECT / UPDATE / DELETE round-trips work against the live project.
 *
 *   npm run db:check
 *
 * Requires supabase/migrations to have been applied (npm run db:migrate).
 * Creates and removes a throw-away player row; never touches existing data.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(root, ".env.local"));
loadEnvFile(path.join(root, ".env"));

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.SUPABASE_SECRET_KEY ??
  process.env.SUPABASE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !key) {
  console.error("[db:check] SUPABASE_URL / SUPABASE_KEY are not configured.");
  process.exit(1);
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  Prefer: "return=representation",
};

async function rest(path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
}

// PostgREST caches the schema; ask it to reload before probing.
await (async () => {
  try {
    const { Client } = await import("pg");
    if (!process.env.DATABASE_URL) return;
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 15000,
    });
    await client.connect();
    await client.query("notify pgrst, 'reload schema'");
    await client.end();
    console.log("[db:check] asked PostgREST to reload its schema cache");
  } catch {
    console.log("[db:check] could not notify PostgREST (no DATABASE_URL) — continuing");
  }
})();

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const stamp = Date.now();
const telegramId = 9_000_000_000_000_000n + BigInt(stamp % 1_000_000);
let createdId = null;

// 1. schema present -----------------------------------------------------------
const probe = await rest("mc_players?select=id&limit=1");
if (probe.status === 200) {
  record("schema: mc_players table reachable", true);
} else if (probe.status === 404 && String(probe.body?.message ?? "").includes("schema cache")) {
  record("schema: mc_players table reachable", false, "table missing — run `npm run db:migrate`");
  console.log("\nAborting: schema not provisioned.");
  process.exit(1);
} else {
  record("schema: mc_players table reachable", false, `HTTP ${probe.status}`);
  process.exit(1);
}

// 2. INSERT -------------------------------------------------------------------
const insert = await rest("mc_players", {
  method: "POST",
  headers: { Prefer: "return=representation" },
  body: JSON.stringify({
    telegram_id: telegramId.toString(),
    username: `dbcheck_${stamp}`,
    first_name: "DB",
    last_name: "Check",
    display_name: `dbcheck_${stamp}`,
    photo_url: null,
    language: "en",
  }),
});
if (insert.status === 201 && Array.isArray(insert.body) && insert.body[0]?.id) {
  createdId = insert.body[0].id;
  record("write: INSERT player", true, createdId);
} else {
  record("write: INSERT player", false, `HTTP ${insert.status} ${JSON.stringify(insert.body)}`);
  process.exit(1);
}

// 3. SELECT -------------------------------------------------------------------
// the display_name trigger (0003) recomputes the label from the first/last name,
// so the stored value is the nickname rather than the handle we sent
const read = await rest(`mc_players?id=eq.${createdId}&select=id,display_name,rating`);
if (read.status === 200 && read.body?.[0]?.display_name === "DB Check") {
  record("read: SELECT player by id", true, `display_name="${read.body[0].display_name}" rating=${read.body[0].rating}`);
} else {
  record("read: SELECT player by id", false, `HTTP ${read.status} display_name=${read.body?.[0]?.display_name}`);
}

// 4. UPDATE -------------------------------------------------------------------
const update = await rest(`mc_players?id=eq.${createdId}`, {
  method: "PATCH",
  body: JSON.stringify({ language: "ru" }),
});
const updated = await rest(`mc_players?id=eq.${createdId}&select=language`);
if (updated.status === 200 && updated.body?.[0]?.language === "ru") {
  record("write: UPDATE player", true);
} else {
  record("write: UPDATE player", false, `HTTP ${update.status}/${updated.status}`);
}

// 5. Atomic RPC: join_lobby ----------------------------------------------------
const lobbyInsert = await rest("mc_lobbies", {
  method: "POST",
  body: JSON.stringify({
    code: `CHK-${stamp.toString().slice(-6)}`,
    name: "db-check",
    mode: "PRIVATE",
    status: "waiting",
    phase: "waiting",
    host_id: createdId,
    max_players: 8,
    state: {},
  }),
});
if (lobbyInsert.status === 201 && lobbyInsert.body?.[0]?.id) {
  const lobbyId = lobbyInsert.body[0].id;
  record("write: INSERT lobby", true, lobbyId);

  const joined = await rest("rpc/join_lobby", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ p_lobby_id: lobbyId, p_player_id: createdId }),
  });
  record("rpc: join_lobby", joined.status === 200 || joined.status === 204, `HTTP ${joined.status}`);

  const notEnough = await rest("rpc/start_game", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ p_lobby_id: lobbyId, p_player_id: createdId, p_min_players: 5 }),
  });
  const msg = String(notEnough.body?.message ?? "");
  record(
    "rpc: start_game rejects a short lobby",
    notEnough.status >= 400 && msg.includes("not_enough_players"),
    msg || `HTTP ${notEnough.status}`,
  );

  const left = await rest("rpc/leave_lobby", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ p_lobby_id: lobbyId, p_player_id: createdId }),
  });
  record("rpc: leave_lobby", left.status === 200 || left.status === 204, `HTTP ${left.status}`);

  const board = await rest("rpc/leaderboard", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ p_limit: 5, p_offset: 0 }),
  });
  record("rpc: leaderboard", board.status === 200, `HTTP ${board.status}`);

  await rest(`mc_lobbies?id=eq.${lobbyId}`, { method: "DELETE" });
} else {
  record("write: INSERT lobby", false, `HTTP ${lobbyInsert.status} ${JSON.stringify(lobbyInsert.body)}`);
}

/* ------------------------------------------------------- 5b. rating & survival */

// PostgREST wraps a table-returning function in an array but returns a scalar
// function's value bare, so unwrap defensively before asserting on it.
const scalar = (body) => (Array.isArray(body) ? body[0] : body);

// The rating arithmetic is asserted as a mirror in tests/statistics.test.ts, but
// the parts that only exist in SQL — the side-aware `expected`, the survival
// flag and the idempotency guard — have to be proven against the live function.
const ratingLobby = await rest("mc_lobbies", {
  method: "POST",
  headers: { Prefer: "return=representation" },
  body: JSON.stringify({
    code: `RAT-${stamp.toString().slice(-6)}`,
    name: "db-check rating",
    mode: "PRIVATE",
    status: "playing",
    phase: "day",
    round_number: 2,
    host_id: createdId,
    max_players: 8,
    state: {},
  }),
});

if (ratingLobby.status === 201 && ratingLobby.body?.[0]?.id) {
  const rlId = ratingLobby.body[0].id;
  await rest("mc_lobby_members", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ lobby_id: rlId, player_id: createdId, seat: 1, is_alive: false }),
  });
  const game = await rest("mc_games", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ lobby_id: rlId, status: "active", player_count: 5 }),
  });
  const gameId = game.body?.[0]?.id;
  if (gameId) {
    await rest("mc_game_players", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ game_id: gameId, player_id: createdId, role: "citizen" }),
    });

    const rates = await rest("rpc/mc_side_win_rates", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: "{}",
    });
    const townRate = Number(rates.body?.[0]?.town_rate ?? 0.65);
    const expectedDelta = Math.round((1 - townRate) * 24 * 100) / 100;

    const finished = await rest("rpc/finish_game", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ p_game_id: gameId, p_winner: "town", p_rounds: 2 }),
    });
    const played = scalar(finished.body)?.rating_changes?.[0];
    record(
      "rating: a win is scored against the side's own win rate",
      finished.status === 200 && Math.abs(Number(played?.delta) - expectedDelta) < 0.02,
      `delta=${played?.delta} expected≈${expectedDelta} (town wins ${Math.round(townRate * 100)}%)`,
    );
    record(
      "rating: one game cannot move the score far",
      Math.abs(Number(played?.delta)) <= 24,
      `|delta|=${Math.abs(Number(played?.delta))}`,
    );

    const outcome = await rest(
      `mc_game_players?game_id=eq.${gameId}&player_id=eq.${createdId}&select=won,survived`,
    );
    record(
      "survival: taken from the live seat, not the column default",
      outcome.body?.[0]?.survived === false,
      `survived=${outcome.body?.[0]?.survived} (the seat was marked dead)`,
    );

    const stats = await rest(`mc_players?id=eq.${createdId}&select=games_played,games_won,rating`);
    record(
      "rating: counters moved exactly once",
      stats.body?.[0]?.games_played === 1 && stats.body?.[0]?.games_won === 1,
      `played=${stats.body?.[0]?.games_played} won=${stats.body?.[0]?.games_won}`,
    );

    const again = await rest("rpc/finish_game", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ p_game_id: gameId, p_winner: "town", p_rounds: 2 }),
    });
    record(
      "rating: finishing twice is a no-op",
      scalar(again.body)?.already_finished === true,
      JSON.stringify(scalar(again.body)),
    );

    const rank = await rest("rpc/leaderboard_rank", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ p_player_id: createdId }),
    });
    record(
      "leaderboard: a single match is not enough to be ranked",
      Number(scalar(rank.body)) === 0,
      `rank=${scalar(rank.body)}`,
    );
  }

  await rest(`mc_games?lobby_id=eq.${rlId}`, { method: "DELETE" });
  await rest(`mc_lobbies?id=eq.${rlId}`, { method: "DELETE" });
}

// 6. DELETE -------------------------------------------------------------------
const cleanup = await rest(`mc_players?id=eq.${createdId}`, { method: "DELETE" });
record("write: DELETE player", cleanup.status >= 200 && cleanup.status < 300, `HTTP ${cleanup.status}`);

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length === 0 ? 0 : 1);
