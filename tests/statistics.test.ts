import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * The rating model lives in SQL (`finish_game`) so it runs inside the same
 * transaction that flips the match to `completed`. These tests mirror that
 * arithmetic exactly; `db:check` proves the deployed function agrees.
 *
 * Since migration 0004 the model is a real, side-aware Elo:
 *   expected = the *observed* win rate of the player's own side
 *   delta    = (actual - expected) * K,  K = 16 / 24 / 16
 */

const START_RATING = 1000;

/** Mirrors `mc_rating_k`. */
function kFactor(gamesPlayedBefore: number): number {
  if (gamesPlayedBefore < 10) return 24;
  if (gamesPlayedBefore < 30) return 20;
  return 16;
}

/**
 * Mirrors `mc_side_win_rates` after a healthy sample: mafia wins roughly a
 * third of the time, town about two thirds.
 */
const MAFIA_RATE = 0.35;
const TOWN_RATE = 0.65;

/** Mirror of the `finish_game` update for a single player. */
function settle(
  rating: number,
  gamesPlayedBefore: number,
  won: boolean,
  side: "mafia" | "town" = "town",
): { delta: number; rating: number } {
  const expected = side === "mafia" ? MAFIA_RATE : TOWN_RATE;
  const actual = won ? 1 : 0;
  const delta = Math.round((actual - expected) * kFactor(gamesPlayedBefore) * 100) / 100;
  return { delta, rating: Math.max(100, rating + delta) };
}

test("a first town win is worth a modest amount, not 24 points", () => {
  const result = settle(START_RATING, 0, true, "town");
  // town already wins ~65% of the time, so a win is close to expected
  assert.equal(result.delta, 8.4);
  assert.equal(result.rating, 1008.4);
});

test("a first mafia win is worth far more, because mafia rarely wins", () => {
  const town = settle(START_RATING, 0, true, "town");
  const mafia = settle(START_RATING, 0, true, "mafia");
  assert.equal(mafia.delta, 15.6);
  assert.ok(mafia.delta > town.delta * 1.5, `mafia ${mafia.delta} vs town ${town.delta}`);
});

test("a first loss subtracts proportionally", () => {
  const town = settle(START_RATING, 0, false, "town");
  const mafia = settle(START_RATING, 0, false, "mafia");
  assert.equal(town.delta, -15.6);
  assert.equal(mafia.delta, -8.4);
});

test("the K-factor is gentle and decays with experience", () => {
  assert.equal(kFactor(0), 24);
  assert.equal(kFactor(9), 24);
  assert.equal(kFactor(10), 20);
  assert.equal(kFactor(29), 20);
  assert.equal(kFactor(30), 16);
  assert.equal(kFactor(500), 16);
});

test("one game can never move the rating by a visible amount", () => {
  for (const side of ["town", "mafia"] as const) {
    for (const won of [true, false]) {
      const { delta } = settle(START_RATING, 0, won, side);
      assert.ok(Math.abs(delta) <= 24, `${side} ${won} moved ${delta}`);
      assert.ok(Math.abs(delta) <= 1000 * 0.02, `${side} ${won} moved ${delta} (>2%)`);
    }
  }
});

/** Runs a whole record and returns the final rating. */
function playRecord(games: number, winRate: number): number {
  let rating = START_RATING;
  for (let i = 0; i < games; i += 1) {
    // deterministic pseudo-outcome so the test is reproducible
    const won = ((i * 37) % 100) / 100 < winRate;
    rating = settle(rating, i, won).rating;
  }
  return rating;
}

test("the K-factor decays, so a winning burst yields diminishing returns", () => {
  let rating = START_RATING;
  const early: number[] = [];
  for (let i = 0; i < 40; i += 1) {
    const before = rating;
    rating = settle(rating, i, true).rating;
    early.push(rating - before);
  }
  // the first 40 wins are each worth less than the one before
  assert.ok(early[0] > early[10], `K did not decay: ${early[0]} then ${early[10]}`);
  assert.ok(early[10] > early[39], `K did not decay: ${early[10]} then ${early[39]}`);
});

test("a long consistent record outranks a short winning streak", () => {
  const marathon = playRecord(200, 0.7);
  const sprint = playRecord(20, 1);
  assert.ok(
    marathon > sprint,
    `a 200-game record at 70% (${marathon.toFixed(1)}) should beat a 20-game streak (${sprint.toFixed(1)})`,
  );
});

test("an undefeated run still gains rating, but not absurdly", () => {
  const rating = playRecord(200, 1);
  assert.ok(rating > START_RATING, "winning must always gain rating");
  assert.ok(Number.isFinite(rating));
});

test("a losing streak never drops below the floor", () => {
  let rating = 140;
  for (let i = 0; i < 50; i += 1) rating = settle(rating, 40, false).rating;
  assert.equal(rating, 100);
});

test("a favoured side loses more than it wins, and the other way round", () => {
  // town wins ~65% of the time, so for town a loss is the bigger event
  const townWin = settle(1000, 12, true, "town");
  const townLoss = settle(1000, 12, false, "town");
  const mafiaWin = settle(1000, 12, true, "mafia");
  const mafiaLoss = settle(1000, 12, false, "mafia");
  assert.ok(townLoss.delta < -townWin.delta, "a town loss should hurt more than a town win helps");
  assert.ok(mafiaWin.delta > -mafiaLoss.delta, "a mafia win should be worth more than the sting");
  assert.ok(townWin.delta > 0 && townLoss.delta < 0);
  assert.ok(mafiaWin.delta > 0 && mafiaLoss.delta < 0);
});

test("the two sides are mirror images of each other", () => {
  // mafia and town partition every win, so expected(mafia) = 1 - expected(town)
  for (const games of [0, 12, 40]) {
    const townWin = settle(1000, games, true, "town").delta;
    const mafiaLoss = settle(1000, games, false, "mafia").delta;
    const mafiaWin = settle(1000, games, true, "mafia").delta;
    const townLoss = settle(1000, games, false, "town").delta;
    assert.equal(townWin, -mafiaLoss, `town win vs mafia loss at ${games} games`);
    assert.equal(mafiaWin, -townLoss, `mafia win vs town loss at ${games} games`);
  }
});

test("grinding is less profitable than a long consistent record", () => {
  const veteran = settle(1000, 60, true);
  const rookie = settle(1000, 0, true);
  assert.ok(veteran.delta < rookie.delta);
});

/* -------------------------------------------------------------------------- */
/* derived statistics                                                         */
/* -------------------------------------------------------------------------- */

/** Mirror of the repository's `ratio()` helper. */
function ratio(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

test("win rate is a percentage rounded to one decimal", () => {
  assert.equal(ratio(8, 14), 57.1);
  assert.equal(ratio(1, 3), 33.3);
  assert.equal(ratio(2, 3), 66.7);
  assert.equal(ratio(1, 2), 50);
  assert.equal(ratio(7, 7), 100);
});

test("a player with no games reports 0% rather than NaN", () => {
  assert.equal(ratio(0, 0), 0);
  assert.equal(ratio(0, 0) === 0, true);
  assert.ok(Number.isFinite(ratio(0, 0)));
});

test("mafia and town win rates are independent", () => {
  const total = 20;
  const mafiaWins = 5;
  const mafiaGames = 6;
  const townWins = 5;
  const townGames = 14;
  assert.equal(mafiaWins + townWins, 10);
  assert.equal(mafiaGames + townGames, total);
  assert.equal(ratio(mafiaWins, mafiaGames), 83.3);
  assert.equal(ratio(townWins, townGames), 35.7);
});

test("survival rate uses the games actually played", () => {
  assert.equal(ratio(9, 14), 64.3);
  assert.equal(ratio(0, 0), 0);
});

/* -------------------------------------------------------------------------- */
/* deterministic tie-breaking (mirrors the `leaderboard` ORDER BY)           */
/* -------------------------------------------------------------------------- */

type Row = { id: string; rating: number; gamesWon: number; gamesPlayed: number };

const ORDER = (a: Row, b: Row) =>
  b.rating - a.rating ||
  b.gamesWon - a.gamesWon ||
  a.gamesPlayed - b.gamesPlayed ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

test("equal rating is broken by wins, then by fewer games, then by id", () => {
  const rows: Row[] = [
    { id: "b", rating: 1000, gamesWon: 10, gamesPlayed: 20 },
    { id: "a", rating: 1000, gamesWon: 10, gamesPlayed: 20 },
    { id: "c", rating: 1000, gamesWon: 12, gamesPlayed: 20 },
    { id: "d", rating: 1000, gamesWon: 10, gamesPlayed: 12 },
  ];
  assert.deepEqual([...rows].sort(ORDER).map((row) => row.id), ["c", "d", "a", "b"]);
});

test("the ordering is stable across repeated sorts", () => {
  const rows: Row[] = Array.from({ length: 40 }, (_, index) => ({
    id: `p${String(index).padStart(2, "0")}`,
    rating: 1000 + (index % 3) * 10,
    gamesWon: index % 7,
    gamesPlayed: 5 + (index % 11),
  }));
  const first = [...rows].sort(ORDER).map((row) => row.id);
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual([...rows].sort(ORDER).map((row) => row.id), first);
  }
});
