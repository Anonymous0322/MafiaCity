import type { GamePhase, GamePlayer, GameRole, InvestigationView } from "@/lib/types";
import type { NightActions } from "@/lib/game/rules";

/**
 * Smart, human-like AI bots for Mafia City.
 *
 * Bots are stored as regular `mc_players` rows with negative `telegram_id`s so
 * they require zero schema migrations and integrate cleanly with the existing
 * Postgres RPCs (`join_lobby`, `start_game`, `finish_game`).
 */

export type BotPersona = {
  telegramId: number;
  username: string;
  firstName: string;
  displayName: string;
};

export const BOT_PERSONAS: BotPersona[] = [
  { telegramId: -900001, username: "ai_aziz", firstName: "Aziz", displayName: "Aziz (AI)" },
  { telegramId: -900002, username: "ai_madina", firstName: "Madina", displayName: "Madina (AI)" },
  { telegramId: -900003, username: "ai_sardor", firstName: "Sardor", displayName: "Sardor (AI)" },
  { telegramId: -900004, username: "ai_nilufar", firstName: "Nilufar", displayName: "Nilufar (AI)" },
  { telegramId: -900005, username: "ai_jasur", firstName: "Jasur", displayName: "Jasur (AI)" },
  { telegramId: -900006, username: "ai_diyora", firstName: "Diyora", displayName: "Diyora (AI)" },
  { telegramId: -900007, username: "ai_bekzod", firstName: "Bekzod", displayName: "Bekzod (AI)" },
  { telegramId: -900008, username: "ai_sevara", firstName: "Sevara", displayName: "Sevara (AI)" },
  { telegramId: -900009, username: "ai_timur", firstName: "Timur", displayName: "Timur (AI)" },
  { telegramId: -900010, username: "ai_kamila", firstName: "Kamila", displayName: "Kamila (AI)" },
  { telegramId: -900011, username: "ai_umid", firstName: "Umid", displayName: "Umid (AI)" },
  { telegramId: -900012, username: "ai_shahnoza", firstName: "Shahnoza", displayName: "Shahnoza (AI)" },
  { telegramId: -900013, username: "ai_otabek", firstName: "Otabek", displayName: "Otabek (AI)" },
  { telegramId: -900014, username: "ai_malika", firstName: "Malika", displayName: "Malika (AI)" },
  { telegramId: -900015, username: "ai_bobur", firstName: "Bobur", displayName: "Bobur (AI)" },
];

export function isBotTelegramId(telegramId: number | string | null | undefined): boolean {
  const num = Number(telegramId);
  return Number.isFinite(num) && num < 0;
}

/** Simple deterministic hash in [0, 1) so bot "thinking delays" stay stable across polls. */
function stableHash01(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * How many milliseconds after `phaseStartedAt` a bot should wait before acting.
 * Gives players a realistic sense that bots are "thinking" instead of snapping
 * instantaneously on millisecond zero.
 */
export function botThinkDelayMs(
  lobbyId: string,
  round: number,
  phase: GamePhase,
  botId: string,
): number {
  const r = stableHash01(`${lobbyId}:${round}:${phase}:${botId}`);
  // 4.5s – 9.0s thinking window so games don't rush and players have time to chat.
  return Math.round(4500 + r * 4500);
}

function pickRandom<T>(items: T[], rng: () => number = Math.random): T | null {
  if (items.length === 0) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))] ?? null;
}

/**
 * Smart night decision for a single AI bot.
 * Returns `null` for citizens, dead bots, or when no valid target exists.
 */
export function chooseBotNightAction(
  bot: GamePlayer,
  players: GamePlayer[],
  nightActions: NightActions,
  context: {
    round: number;
    investigations?: InvestigationView[];
    rng?: () => number;
  },
): string | null {
  const rng = context.rng ?? Math.random;
  if (!bot.alive) return null;

  const role: GameRole | undefined = bot.role;
  if (!role || role === "citizen") return null;

  const alive = players.filter((p) => p.alive);

  if (role === "mafia") {
    const validTargets = alive.filter((p) => p.id !== bot.id && p.role !== "mafia");
    if (validTargets.length === 0) return null;

    // Coordinate with living mafia allies: strongly prefer agreeing on an ally's vote.
    const allyVotes = Object.entries(nightActions.mafiaVotes)
      .filter(([voterId]) => voterId !== bot.id)
      .map(([, targetId]) => targetId)
      .filter((targetId) => validTargets.some((t) => t.id === targetId));

    if (allyVotes.length > 0 && rng() < 0.85) {
      return pickRandom(allyVotes, rng);
    }

    return pickRandom(validTargets, rng)?.id ?? null;
  }

  if (role === "doctor") {
    if (alive.length === 0) return null;
    // Slight human-like tendency to self-protect occasionally on round 1 or late game.
    const selfChance = context.round === 1 ? 0.28 : alive.length <= 4 ? 0.45 : 0.22;
    if (rng() < selfChance) return bot.id;

    const others = alive.filter((p) => p.id !== bot.id);
    if (others.length === 0) return bot.id;
    return pickRandom(others, rng)?.id ?? null;
  }

  if (role === "detective") {
    const alreadyChecked = new Set((context.investigations ?? []).map((inv) => inv.playerId));
    const others = alive.filter((p) => p.id !== bot.id);
    if (others.length === 0) return null;

    // Always prefer someone not yet investigated.
    const unchecked = others.filter((p) => !alreadyChecked.has(p.id));
    const pool = unchecked.length > 0 ? unchecked : others;
    return pickRandom(pool, rng)?.id ?? null;
  }

  return null;
}

/**
 * Smart day vote decision for a single AI bot.
 * Uses detective memory, mafia team deception, and realistic crowd dynamics.
 */
export function chooseBotDayVote(
  bot: GamePlayer,
  players: GamePlayer[],
  currentVotes: Record<string, string>,
  context: {
    investigations?: InvestigationView[];
    rng?: () => number;
  } = {},
): string | null {
  const rng = context.rng ?? Math.random;
  if (!bot.alive) return null;

  const aliveOthers = players.filter((p) => p.alive && p.id !== bot.id);
  if (aliveOthers.length === 0) return null;

  const knownMafia = new Set(
    (context.investigations ?? [])
      .filter((inv) => inv.isMafia)
      .map((inv) => inv.playerId),
  );
  const knownInnocent = new Set(
    (context.investigations ?? [])
      .filter((inv) => !inv.isMafia)
      .map((inv) => inv.playerId),
  );

  // Tally votes cast so far for bandwagon / suspicion awareness.
  const tally = new Map<string, number>();
  for (const [voterId, targetId] of Object.entries(currentVotes)) {
    const voter = players.find((p) => p.id === voterId);
    if (!voter?.alive) continue;
    if (!aliveOthers.some((t) => t.id === targetId)) continue;
    tally.set(targetId, (tally.get(targetId) ?? 0) + 1);
  }

  // 1) Detective: vote directly for confirmed mafia; never vote confirmed innocent.
  if (bot.role === "detective") {
    const confirmedMafiaTargets = aliveOthers.filter((p) => knownMafia.has(p.id));
    if (confirmedMafiaTargets.length > 0 && rng() < 0.95) {
      return pickRandom(confirmedMafiaTargets, rng)?.id ?? null;
    }
    const suspects = aliveOthers.filter((p) => !knownInnocent.has(p.id));
    const pool = suspects.length > 0 ? suspects : aliveOthers;
    return pickWeightedByVotes(pool, tally, 0.35, rng);
  }

  // 2) Mafia: protect teammates and bandwagon on innocents to control the day vote.
  if (bot.role === "mafia") {
    const innocents = aliveOthers.filter((p) => p.role !== "mafia");
    const pool = innocents.length > 0 ? innocents : aliveOthers;
    return pickWeightedByVotes(pool, tally, 0.72, rng);
  }

  // 3) Town (Citizen / Doctor): mix of independent suspicion and soft crowd reading.
  return pickWeightedByVotes(aliveOthers, tally, 0.4, rng);
}

function pickWeightedByVotes(
  pool: GamePlayer[],
  tally: Map<string, number>,
  bandwagonChance: number,
  rng: () => number,
): string | null {
  if (pool.length === 0) return null;

  const leaders = pool
    .map((p) => ({ player: p, votes: tally.get(p.id) ?? 0 }))
    .filter((entry) => entry.votes > 0)
    .sort((a, b) => b.votes - a.votes);

  if (leaders.length > 0 && rng() < bandwagonChance) {
    const topVotes = leaders[0].votes;
    const top = leaders.filter((entry) => entry.votes === topVotes).map((entry) => entry.player);
    return pickRandom(top, rng)?.id ?? null;
  }

  return pickRandom(pool, rng)?.id ?? null;
}

/**
 * Generates a short, natural human-like chat line for an AI bot so the table
 * feels alive during day discussions and secret mafia night coordination.
 */
export function generateBotChatLine(input: {
  bot: GamePlayer;
  phase: GamePhase;
  targetName?: string;
  channel: "public" | "mafia";
  isConfirmedMafia?: boolean;
  rng?: () => number;
}): string | null {
  const rng = input.rng ?? Math.random;
  const name = input.targetName;

  if (input.channel === "mafia" && input.phase === "night") {
    const lines = name
      ? [
          `Keling, bu tunda ${name} ni tanlaymiz.`,
          `${name} xavfli ko‘rinyapti, shunga uramiz.`,
          `Menimcha ${name} yaxshi nishon.`,
        ]
      : ["Jim yuramiz, kunduzi shubha uyg‘otmaylik."];
    return pickRandom(lines, rng);
  }

  if (input.channel === "public" && input.phase === "day") {
    if (input.isConfirmedMafia && name) {
      return `Menda dalil bor! ${name} — mafiya, ovoz bering!`;
    }
    const lines = name
      ? [
          `${name} biroz shubhali tuyulyapti…`,
          `Kimda fikr bor? Men ${name} ni tekshirgan bo‘lardim.`,
          `Hozircha ${name} ga ovoz beryapman.`,
          `Shoshilmaylik, lekin ${name} menga yoqmayapti.`,
        ]
      : [
          "Men oddiy fuqaro, mafiyani topishimiz kerak.",
          "Kimdir biror narsa sezdima?",
          "Ehtiyotkorlik bilan ovoz beraylik.",
        ];
    return pickRandom(lines, rng);
  }

  return null;
}
