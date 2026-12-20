import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, requirePlayerId } from "@/lib/api/auth";
import {
  addBotsToLobby,
  AppError,
  cancelIfOnlyBotsRemain,
  createLobby,
  enforcePhaseDeadline,
  expireStaleLobbies,
  getActiveLobbyForPlayer,
  getLobbyById,
  joinLobby,
  leaveLobby,
  listOpenLobbies,
  markLobbyHost,
  MAX_PLAYERS,
  MIN_PLAYERS,
  presentLobby,
  presentLobbySummaries,
  resolveLobby,
  runPendingBotTurns,
  sendChatMessage,
  startLobbyGame,
  submitGameAction,
  touchPresence,
} from "@/lib/db/repository";
import { publishLobbyChange } from "@/lib/game/realtime";
import type { LobbyMode } from "@/lib/types";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    name: z.string().trim().min(2).max(32),
    mode: z.enum(["PUBLIC", "PRIVATE"]),
    maxPlayers: z.number().int().min(MIN_PLAYERS).max(MAX_PLAYERS),
  }),
  z.object({ action: z.literal("join"), reference: z.string().trim().min(3).max(40) }),
  z.object({ action: z.literal("leave"), lobbyId: z.string().uuid() }),
  z.object({ action: z.literal("start"), lobbyId: z.string().uuid() }),
  z.object({
    action: z.literal("add_bots"),
    lobbyId: z.string().uuid(),
    count: z.number().int().min(1).max(15).optional(),
  }),
  z.object({
    action: z.literal("chat"),
    lobbyId: z.string().uuid(),
    channel: z.enum(["public", "mafia"]),
    text: z.string().trim().min(1).max(240),
  }),
  z.object({
    action: z.enum(["night", "vote"]),
    lobbyId: z.string().uuid(),
    targetId: z.string().uuid(),
  }),
]);

export const dynamic = "force-dynamic";

/**
 * GET /api/lobbies
 *   ?current=1  -> { lobby: LobbyView } for the lobby the player sits in
 *   ?id=<uuid>  -> { lobby: LobbyView } for one lobby
 *   ?since=<v>  -> 304 when nothing changed (cheap polling)
 *   default     -> { lobbies: LobbySummary[], current: LobbySummary|null }
 */
export async function GET(request: NextRequest) {
  try {
    const playerId = await requirePlayerId(request);
    await touchPresence(playerId);
    // There is no cron in this project, so room cleanup rides on lobby reads.
    // Throttled inside the repository: most calls are a no-op.
    await expireStaleLobbies();

    const params = request.nextUrl.searchParams;
    const lobbyId = params.get("id");

    if (lobbyId) {
      // the client may pass either the room code or the uuid
      const lobby = await resolveLobby(lobbyId);
      // Advance any AI bots whose thinking window has elapsed.
      const botsChanged = await runPendingBotTurns(lobby);
      const afterBots = botsChanged ? (await getLobbyById(lobby.id)) ?? lobby : lobby;
      // A phase that has outlived its window is force-resolved on read, so an
      // abandoned table always makes progress.
      const deadlineChanged = await enforcePhaseDeadline(afterBots);
      const changed = botsChanged || deadlineChanged;
      const current = deadlineChanged ? (await getLobbyById(lobby.id)) ?? afterBots : afterBots;

      // Fast-path 304 before running the multi-table projection queries.
      const since = Number(params.get("since"));
      const currentVersion = Number(current.version);
      if (!changed && Number.isFinite(since) && Number.isFinite(currentVersion) && since === currentVersion) {
        return new NextResponse(null, { status: 304 });
      }

      if (botsChanged) {
        void publishLobbyChange(current.id, currentVersion, "bot");
      }

      const view = await presentLobby(current, playerId);
      return NextResponse.json({ lobby: view, serverTime: Date.now() });
    }

    if (params.get("current")) {
      const active = await getActiveLobbyForPlayer(playerId);
      if (!active) return NextResponse.json({ lobby: null });
      await enforcePhaseDeadline(active);
      const current = (await getLobbyById(active.id)) ?? active;
      return NextResponse.json({ lobby: await presentLobby(current, playerId) });
    }

    const [open, current] = await Promise.all([
      listOpenLobbies(),
      getActiveLobbyForPlayer(playerId),
    ]);
    const [summaries, currentSummary] = await Promise.all([
      presentLobbySummaries(open),
      current ? presentLobbySummaries([current]) : Promise.resolve([]),
    ]);

    return NextResponse.json({
      lobbies: summaries,
      current: currentSummary[0] ?? null,
      serverTime: Date.now(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  let playerId: string;
  try {
    playerId = await requirePlayerId(request);
  } catch (error) {
    return errorResponse(error);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body", code: "invalid" }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body", code: "invalid" }, { status: 400 });
  }
  const input = parsed.data;

  try {
    await touchPresence(playerId);

    switch (input.action) {
      case "create": {
        // one live lobby per player
        const active = await getActiveLobbyForPlayer(playerId);
        if (active) {
          throw new AppError("conflict", "player_in_other_lobby", 409);
        }
        const lobby = await createLobby({
          hostId: playerId,
          name: input.name,
          mode: input.mode as LobbyMode,
          maxPlayers: input.maxPlayers,
        });
        await joinLobby(lobby.id, playerId);
        await markLobbyHost(lobby.id, playerId);
        const created = (await getLobbyById(lobby.id))!;
        const view = await presentLobby(created, playerId);
        void publishLobbyChange(created.id, view.version, "created");
        return NextResponse.json({ success: true, lobby: view }, { status: 201 });
      }
      case "join": {
        const lobby = await joinLobby(input.reference, playerId);
        const view = await presentLobby(lobby, playerId);
        void publishLobbyChange(lobby.id, view.version, "joined");
        return NextResponse.json({ success: true, lobby: view });
      }
      case "leave": {
        const before = await getLobbyById(input.lobbyId);
        await leaveLobby(input.lobbyId, playerId);
        if (before) {
          await cancelIfOnlyBotsRemain(before.id);
          void publishLobbyChange(before.id, Date.now(), "left");
        }
        return NextResponse.json({ success: true });
      }
      case "add_bots": {
        const { lobby, addedCount } = await addBotsToLobby(input.lobbyId, playerId, input.count);
        const view = await presentLobby(lobby, playerId);
        void publishLobbyChange(lobby.id, view.version, "bots_added");
        return NextResponse.json({ success: true, lobby: view, addedCount });
      }
      case "chat": {
        const view = await sendChatMessage(input.lobbyId, playerId, {
          channel: input.channel,
          text: input.text,
        });
        void publishLobbyChange(view.id, view.version, "chat");
        return NextResponse.json({ success: true, lobby: view });
      }
      case "start": {
        const lobby = await startLobbyGame(input.lobbyId, playerId);
        const view = await presentLobby(lobby, playerId);
        void publishLobbyChange(lobby.id, view.version, "started");
        return NextResponse.json({ success: true, lobby: view });
      }
      default: {
        const view = await submitGameAction(input.lobbyId, playerId, {
          action: input.action,
          targetId: input.targetId,
        });
        void publishLobbyChange(view.id, view.version, input.action);
        return NextResponse.json({ success: true, lobby: view });
      }
    }
  } catch (error) {
    return errorResponse(error);
  }
}
