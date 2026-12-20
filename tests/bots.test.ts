import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BOT_PERSONAS,
  botThinkDelayMs,
  chooseBotDayVote,
  chooseBotNightAction,
  generateBotChatLine,
  isBotTelegramId,
} from "@/lib/game/bots";
import type { GamePlayer } from "@/lib/types";

function mkPlayer(id: string, role: GamePlayer["role"], alive = true): GamePlayer {
  return { id, name: id, username: id, avatar: null, alive, role };
}

test("isBotTelegramId treats negative ids as bots and positive as humans", () => {
  assert.equal(isBotTelegramId(-900001), true);
  assert.equal(isBotTelegramId("-900005"), true);
  assert.equal(isBotTelegramId(123456789), false);
  assert.equal(isBotTelegramId(0), false);
  assert.equal(isBotTelegramId(null), false);
});

test("BOT_PERSONAS has unique negative telegram ids and unique usernames", () => {
  const ids = new Set(BOT_PERSONAS.map((b) => b.telegramId));
  const names = new Set(BOT_PERSONAS.map((b) => b.username));
  assert.equal(ids.size, BOT_PERSONAS.length);
  assert.equal(names.size, BOT_PERSONAS.length);
  for (const persona of BOT_PERSONAS) {
    assert.ok(persona.telegramId < 0, `${persona.username} must have negative telegramId`);
    assert.ok(persona.displayName.length > 0);
  }
});

test("botThinkDelayMs is deterministic and within 4500-9000ms", () => {
  const a = botThinkDelayMs("lobby-1", 1, "night", "bot-1");
  const b = botThinkDelayMs("lobby-1", 1, "night", "bot-1");
  assert.equal(a, b);
  assert.ok(a >= 4500 && a <= 9000, `delay out of range: ${a}`);
});

test("generateBotChatLine returns natural lines for mafia night and day discussion", () => {
  const bot = mkPlayer("b1", "mafia");
  const mafiaLine = generateBotChatLine({
    bot,
    phase: "night",
    channel: "mafia",
    targetName: "Ali",
    rng: () => 0,
  });
  assert.ok(mafiaLine && mafiaLine.includes("Ali"));

  const detLine = generateBotChatLine({
    bot: mkPlayer("d1", "detective"),
    phase: "day",
    channel: "public",
    targetName: "Vali",
    isConfirmedMafia: true,
  });
  assert.ok(detLine && detLine.includes("Vali"));
});

test("mafia bot coordinates with ally vote and never targets allies or dead players", () => {
  const players = [
    mkPlayer("m1", "mafia"),
    mkPlayer("m2", "mafia"),
    mkPlayer("c1", "citizen"),
    mkPlayer("c2", "citizen"),
    mkPlayer("dead", "citizen", false),
  ];
  const target = chooseBotNightAction(
    players[0],
    players,
    { mafiaVotes: { m2: "c2" } },
    { round: 1, rng: () => 0.1 },
  );
  assert.equal(target, "c2");
});

test("detective bot skips already-investigated players at night", () => {
  const players = [
    mkPlayer("det", "detective"),
    mkPlayer("p1", "citizen"),
    mkPlayer("p2", "mafia"),
  ];
  const target = chooseBotNightAction(
    players[0],
    players,
    { mafiaVotes: {} },
    {
      round: 2,
      investigations: [{ playerId: "p1", playerName: "p1", isMafia: false, round: 1 }],
      rng: () => 0.0,
    },
  );
  assert.equal(target, "p2");
});

test("detective bot votes directly for confirmed mafia during the day", () => {
  const players = [
    mkPlayer("det", "detective"),
    mkPlayer("p1", "citizen"),
    mkPlayer("p2", "mafia"),
  ];
  const vote = chooseBotDayVote(
    players[0],
    players,
    {},
    {
      investigations: [{ playerId: "p2", playerName: "p2", isMafia: true, round: 1 }],
      rng: () => 0.2,
    },
  );
  assert.equal(vote, "p2");
});

test("mafia bot never votes for a mafia teammate during the day", () => {
  const players = [
    mkPlayer("m1", "mafia"),
    mkPlayer("m2", "mafia"),
    mkPlayer("c1", "citizen"),
  ];
  for (let i = 0; i < 20; i += 1) {
    const vote = chooseBotDayVote(players[0], players, { c1: "m2" }, { rng: () => i / 20 });
    assert.equal(vote, "c1");
  }
});

test("citizen bot sleeps at night and returns null", () => {
  const players = [mkPlayer("c1", "citizen"), mkPlayer("m1", "mafia")];
  assert.equal(
    chooseBotNightAction(players[0], players, { mafiaVotes: {} }, { round: 1 }),
    null,
  );
});
