"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Check,
  ChevronRight,
  CircleHelp,
  Crown,
  LogOut,
  Moon,
  ScrollText,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Swords,
  Trophy,
  UsersRound,
  Vote,
  X,
} from "lucide-react";
import { useApp } from "@/app/providers";
import {
  Avatar,
  ConnectionBadge,
  EmptyState,
  ErrorState,
  Loader,
  NoticeBar,
  PageShell,
  TopBar,
} from "@/components/ui";
import { postLobbyAction, useLobby } from "@/components/use-lobby";
import { PhaseBar, PhaseClock } from "@/components/phase-clock";
import {
  GameMoment,
  RoleAmbience,
  RoleReveal,
  momentKindFor,
  useMomentEvent,
} from "@/components/game-moment";
import { GameChat } from "@/components/game-chat";
import { interpolate, roleLabel } from "@/lib/i18n";
import { translateEvent, PHASE_TAG } from "@/lib/game/events";
import { RULES } from "@/lib/game/constants";
import type { GameRole, LobbyView, SeatView } from "@/lib/types";

const ROLE_ICON: Record<GameRole, typeof Skull> = {
  mafia: Skull,
  doctor: Shield,
  detective: Sparkles,
  citizen: UsersRound,
};

const ROLE_DESC_KEY: Record<GameRole, "mafiaDesc" | "doctorDesc" | "detectiveDesc" | "citizenDesc"> = {
  mafia: "mafiaDesc",
  doctor: "doctorDesc",
  detective: "detectiveDesc",
  citizen: "citizenDesc",
};

const ROLE_TIP_KEY: Record<GameRole, "roleTipMafia" | "roleTipDoctor" | "roleTipDetective" | "roleTipCitizen"> = {
  mafia: "roleTipMafia",
  doctor: "roleTipDoctor",
  detective: "roleTipDetective",
  citizen: "roleTipCitizen",
};

export default function GamePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();
  const { t, profile, buzz, failWith, errorText, setLobby } = useApp();
  const { lobby, loading, error, online, refresh, applyLobby } = useLobby(code);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showRole, setShowRole] = useState(false);
  const lastPhase = useRef<string | null>(null);
  const revealedRole = useRef<string | null>(null);

  useEffect(() => {
    setLobby(lobby);
    return () => setLobby(null);
  }, [lobby, setLobby]);

  // phase transitions -> tactile + audio cue
  useEffect(() => {
    if (!lobby) return;
    const marker = `${lobby.code}:${lobby.phase}:${lobby.round}`;
    if (lastPhase.current && lastPhase.current !== marker) {
      buzz(lobby.phase === "finished" ? "heavy" : "medium");
      playPhaseCue(lobby.phase);
    }
    lastPhase.current = marker;
  }, [lobby, buzz]);

  // Your role is announced once, at the moment the match starts. Re-announcing
  // it every time you reopen the Mini App mid-game would just be noise.
  useEffect(() => {
    const role = lobby?.me.role;
    if (!role || !lobby || lobby.status !== "playing" || lobby.round !== 1) return;
    const key = `${lobby.code}:${role}`;
    if (revealedRole.current === key) return;
    revealedRole.current = key;
    setShowRole(true);
  }, [lobby]);

  // a lobby that is still waiting belongs on the room screen
  useEffect(() => {
    if (lobby && lobby.phase === "waiting" && lobby.status === "waiting") {
      router.replace(`/lobby/${lobby.code}`);
    }
  }, [lobby, router]);

  const act = useCallback(
    async (targetId: string) => {
      if (!lobby) return;
      setBusy(true);
      setSelected(targetId);
      const result = await postLobbyAction<{ lobby?: LobbyView }>({
        action: lobby.phase === "night" ? "night" : "vote",
        lobbyId: lobby.id,
        targetId,
      });
      setBusy(false);
      setSelected(null);
      if (!result.ok) {
        buzz("error");
        failWith(result.error, result.code);
        return;
      }
      if (result.data.lobby) {
        applyLobby(result.data.lobby);
      }
      buzz("medium");
    },
    [lobby, buzz, failWith, applyLobby],
  );

  /**
   * Mid-match the seat is *kept*: closing the Mini App, refreshing or
   * navigating away must not forfeit the player's role. Only a finished or
   * cancelled match can actually be left, because then the seat is free again.
   */
  const exit = useCallback(async () => {
    if (!lobby) return;
    const over = lobby.status !== "playing" && lobby.status !== "starting";
    if (!over) {
      buzz("light");
      router.replace("/");
      return;
    }
    setBusy(true);
    const result = await postLobbyAction({ action: "leave", lobbyId: lobby.id });
    setBusy(false);
    if (!result.ok) {
      buzz("error");
      failWith(result.error, result.code);
      return;
    }
    setLeaving(true);
    router.replace("/");
  }, [lobby, buzz, failWith, router]);

  return (
    <PageShell>
      <TopBar />
      <NoticeBar />
      <div className="page-body">
        {loading && !lobby ? (
          <Loader label={t.loading} />
        ) : error && !lobby ? (
          <ErrorState message={errorText(error)} onRetry={() => void refresh()} />
        ) : !lobby ? (
          <EmptyState
            title={errorText("not_found")}
            action={
              <Link className="text-button" href="/">
                {t.back}
              </Link>
            }
          />
        ) : (
          <>
            {/* the night belongs to the roles that act at night */}
            <RoleAmbience
              role={lobby.me.role}
              phase={lobby.phase === "day" ? "day" : "night"}
              active={lobby.status === "playing"}
            />
            <GameBoard
              lobby={lobby}
              online={online}
              busy={busy || leaving}
              viewerId={profile?.id ?? ""}
              selected={selected}
              showLog={showLog}
              onToggleLog={() => setShowLog((value) => !value)}
              onOpenHelp={() => setShowHelp(true)}
              onAct={(id) => void act(id)}
              onLobbyUpdate={applyLobby}
              onExit={() => void exit()}
            />
            <MatchDramas lobby={lobby} />
            {showHelp ? (
              <QuickHelpModal onClose={() => setShowHelp(false)} />
            ) : null}
            {showRole && lobby.me.role ? (
              <RoleReveal
                role={lobby.me.role}
                label={t.role}
                name={roleLabel(lobby.me.role, t)}
                allies={lobby.allies.map((ally) => ally.name)}
                alliesLabel={t.allies}
                skipLabel={t.gotIt}
                onDone={() => setShowRole(false)}
              />
            ) : null}
          </>
        )}
      </div>
    </PageShell>
  );
}

/**
 * Turns each significant chronicle line into a full-screen beat: the rope drops
 * on an elimination, the doctor pulls someone back, night falls, the match ends.
 * Driven by the event id so it fires exactly once per event, and it can be
 * dismissed — a player who has read it four times should not be trapped.
 */
function MatchDramas({ lobby }: { lobby: LobbyView }) {
  const { language, buzz } = useApp();
  const { moment, clear } = useMomentEvent(lobby.events);

  useEffect(() => {
    if (!moment) return;
    buzz(momentKindFor(moment) === "elimination" ? "heavy" : "medium");
  }, [moment, buzz]);

  if (!moment) return null;
  return (
    <GameMoment
      event={moment}
      caption={translateEvent(moment.key, moment.params, language)}
      onDone={clear}
    />
  );
}

function GameBoard({
  lobby,
  online,
  busy,
  viewerId,
  selected,
  showLog,
  onToggleLog,
  onOpenHelp,
  onAct,
  onLobbyUpdate,
  onExit,
}: {
  lobby: LobbyView;
  online: boolean;
  busy: boolean;
  viewerId: string;
  selected: string | null;
  showLog: boolean;
  onToggleLog: () => void;
  onOpenHelp: () => void;
  onAct: (targetId: string) => void;
  onLobbyUpdate: (next: LobbyView) => void;
  onExit: () => void;
}) {
  const { t, language, buzz } = useApp();
  const finished = lobby.status === "completed" && lobby.phase === "finished";
  const cancelled = lobby.status === "cancelled";
  const inPlay = lobby.status === "playing" && (lobby.phase === "night" || lobby.phase === "day");

  const aliveSeats = useMemo(() => lobby.players.filter((p) => p.alive), [lobby.players]);
  const deadSeats = useMemo(() => lobby.players.filter((p) => !p.alive), [lobby.players]);

  const myRole = lobby.me.role;
  const mySide: "mafia" | "town" | null = myRole
    ? myRole === "mafia"
      ? "mafia"
      : "town"
    : null;
  const won = finished && lobby.winner !== null && mySide !== null && lobby.winner === mySide;

  const canAct =
    !finished && !cancelled && lobby.status === "playing" && !lobby.me.actionDone && lobby.me.alive;

  const targets: SeatView[] = useMemo(() => {
    if (!canAct) return [];
    const allyIds = new Set(lobby.allies.map((ally) => ally.id));
    return lobby.players.filter((seat) => {
      if (!seat.alive) return false;
      if (lobby.phase === "night") {
        if (myRole === "citizen") return false;
        // the server rejects these too, but offering them is a bad experience
        if (allyIds.has(seat.id)) return false;
        if (seat.id === viewerId && myRole !== "doctor") return false;
        return true;
      }
      return seat.id !== viewerId;
    });
  }, [canAct, lobby.players, lobby.allies, lobby.phase, myRole, viewerId]);

  return (
    <>
      {/* ---------------- phase header ---------------- */}
      {finished ? (
        <div className={`result-banner ${won ? "result-win" : "result-loss"}`}>
          <Trophy size={26} />
          <strong>{won ? t.won : t.lost}</strong>
          <span>{lobby.winner === "mafia" ? t.mafia : t.town}</span>
          <small>
            {interpolate(t.round, { n: lobby.round })} · {aliveSeats.length}/{lobby.players.length}
          </small>
          {/* the rating move used to be invisible until the player went looking */}
          {lobby.ratingDelta !== null && lobby.ratingDelta !== 0 ? (
            <span className={`result-delta ${lobby.ratingDelta > 0 ? "is-up" : "is-down"}`}>
              {lobby.ratingDelta > 0 ? "+" : ""}
              {Math.round(lobby.ratingDelta * 100) / 100} · {Math.round(lobby.ratingAfter ?? 0)}
            </span>
          ) : null}
        </div>
      ) : cancelled ? (
        <div className="result-banner result-cancelled">
          <LogOut size={22} />
          <strong>{t.cancelled}</strong>
        </div>
      ) : (
        // `key` forces the entry animation to replay on every phase change —
        // React reuses this node, so the class alone would only ever fire once.
        <div
          key={`${lobby.phase}-${lobby.round}`}
          className={`round-banner round-${lobby.phase} phase-pulse`}
          data-phase={lobby.phase}
        >
          <span className="round-icon">
            {lobby.phase === "night" ? <Moon size={22} /> : <Sun size={22} />}
          </span>
          <div className="round-text">
            <strong>
              {lobby.phase === "night" ? t.night : t.day} {lobby.round}
            </strong>
            <span>{PHASE_TAG[lobby.phase === "night" ? "nightQuiet" : "dayGather"][language]}</span>
          </div>
          {inPlay ? (
            <PhaseClock endsAt={lobby.phaseEndsAt} totalSeconds={lobby.phaseSeconds} phase={lobby.phase as "night" | "day"} />
          ) : null}
          <span className="pill">
            <UsersRound size={13} /> {aliveSeats.length}
          </span>
        </div>
      )}

      {inPlay ? (
        <>
          <PhaseBar
            endsAt={lobby.phaseEndsAt}
            totalSeconds={lobby.phaseSeconds}
            phase={lobby.phase as "night" | "day"}
          />
          {/* where are we in the match: night and day alternate, and knowing the
              round count is the difference between "it is taking long" and
              "we are on night 3 of 4" */}
          <div className="round-track" aria-hidden="true">
            {Array.from({ length: Math.max(lobby.round, 1) }, (_, index) => index + 1).map((round) => (
              <span
                key={round}
                className={`round-pip${round === lobby.round ? " is-current" : " is-done"}`}
                style={{ animationDelay: `${round * 45}ms` }}
              >
                {round}
              </span>
            ))}
            <span className="round-track-label">
              {lobby.phase === "night" ? t.night : t.day} · {lobby.round}
            </span>
          </div>
        </>
      ) : null}

      {/* ---------------- what is happening right now ---------------- */}
      {inPlay ? <PhaseGuide lobby={lobby} myRole={myRole} canAct={canAct} /> : null}

      <div className="game-status-row">
        <ConnectionBadge online={online} />
        <div className="game-status-actions">
          <button type="button" className="ghost-button help-chip-button" onClick={onOpenHelp}>
            <CircleHelp size={14} /> {t.quickHelp}
          </button>
          <button type="button" className="ghost-button" onClick={onToggleLog}>
            <ScrollText size={14} /> {t.events} ({lobby.events.length})
          </button>
        </div>
      </div>

      {/* ---------------- dead-simple action box RIGHT at the top ---------------- */}
      {canAct ? (
        <section className="action-box action-box-primary">
          <div className="action-step-banner">
            <span className="guide-pulse" aria-hidden="true" />
            <strong>{t.stepTapNow}</strong>
          </div>
          <p className="action-label">
            {lobby.phase === "day"
              ? t.taskDayVote
              : myRole === "mafia"
                ? t.taskMafiaNight
                : myRole === "doctor"
                  ? t.taskDoctorNight
                  : t.taskDetectiveNight}
          </p>
          <div className="target-list">
            {targets.map((seat) => {
              const verb =
                lobby.phase === "day"
                  ? t.verbVote
                  : myRole === "mafia"
                    ? t.verbEliminate
                    : myRole === "doctor"
                      ? t.verbSave
                      : t.verbCheck;
              return (
                <button
                  type="button"
                  key={seat.id}
                  className={`target-button${selected === seat.id ? " is-selected" : ""}`}
                  disabled={busy}
                  onClick={() => {
                    buzz("select");
                    onAct(seat.id);
                  }}
                >
                  <Avatar name={seat.name} avatar={seat.avatar} size="small" />
                  <span className="target-name">
                    {seat.name}
                    {seat.isBot ? <span className="ai-badge">{t.aiBadge}</span> : null}
                  </span>
                  <span className="target-verb">{verb}</span>
                  <ChevronRight size={15} />
                </button>
              );
            })}
          </div>
        </section>
      ) : lobby.me.actionDone && lobby.me.alive && !finished && !cancelled ? (
        <div className="waiting-action waiting-action-calm">
          <Check size={18} />
          <span>
            {lobby.phase === "night" && myRole === "citizen" ? t.stepSleepCalm : t.stepWaitCalm}
          </span>
          <span className="waiting-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      ) : null}

      {/* ---------------- live public & secret mafia chat ---------------- */}
      {inPlay || finished ? (
        <GameChat lobby={lobby} viewerId={viewerId} onLobbyUpdate={onLobbyUpdate} />
      ) : null}

      {/* ---------------- own role ---------------- */}
      {myRole && !cancelled ? (
        // `key` replays the reveal animation whenever the round changes
        <div key={`role-${lobby.round}`} className={`role-card role-${myRole}`}>
          <span className="role-icon">
            {(() => {
              const Icon = ROLE_ICON[myRole];
              return <Icon size={19} />;
            })()}
          </span>
          <div className="role-body">
            <small>{t.role}</small>
            <strong>{roleLabel(myRole, t)}</strong>
            <p>{t[ROLE_DESC_KEY[myRole]]}</p>
            {myRole === "mafia" && lobby.allies.length > 0 ? (
              <p className="role-allies">
                {t.allies}: {lobby.allies.map((ally) => ally.name).join(", ")}
              </p>
            ) : null}
            <p className="role-tip">{t[ROLE_TIP_KEY[myRole]]}</p>
          </div>
        </div>
      ) : null}

      {/* ---------------- table composition (public counts only) ---------------- */}
      {inPlay || finished ? <TableComposition count={lobby.players.length} /> : null}

      {lobby.investigation ? (
        <div className="investigation-result">
          <Sparkles size={16} />
          <span>
            <strong>{t.investigated}:</strong> {lobby.investigation.playerName} —{" "}
            {lobby.investigation.isMafia ? t.isMafia : t.notMafia}
          </span>
        </div>
      ) : null}

      {!lobby.me.alive && !finished && !cancelled ? (
        <div className="spectator-note">
          <Skull size={15} /> {t.youDied} · {t.spectating}
        </div>
      ) : null}

      {/* ---------------- players ---------------- */}
      <section className="players-block">
        <div className="section-heading">
          <div className="section-heading-text">
            <p className="eyebrow">{t.alive}</p>
            <h3>{t.playersList}</h3>
          </div>
          <span>
            {aliveSeats.length}/{lobby.players.length}
          </span>
        </div>
        <div className="player-board">
          {lobby.players.map((seat) => (
            <PlayerRow
              // the round in the key makes a freshly eliminated player animate in
              key={seat.alive ? seat.id : `${seat.id}-dead-${lobby.round}`}
              seat={seat}
              isMe={seat.id === viewerId}
              revealRole={finished}
              isAlly={mySide === "mafia" && seat.role === "mafia"}
            />
          ))}
        </div>
        {deadSeats.length > 0 ? (
          <p className="eliminations-note">
            <Skull size={12} /> {t.eliminations}: {deadSeats.length}
          </p>
        ) : null}
      </section>

      {/* ---------------- log ---------------- */}
      {showLog ? (
        <section className="events-block events-panel">
          <div className="section-heading">
            <div className="section-heading-text">
              <p className="eyebrow">CHRONICLE</p>
              <h3>{t.events}</h3>
            </div>
            <button type="button" className="icon-button" onClick={onToggleLog} aria-label={t.close}>
              ×
            </button>
          </div>
          {lobby.events.length === 0 ? (
            <p className="muted-copy">—</p>
          ) : (
            <ol className="event-log">
              {lobby.events.map((event) => (
                <li key={event.id} className={`event-line event-${event.kind}`}>
                  <span className="event-round">{event.round}</span>
                  <span>{translateEvent(event.key, event.params, language)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      <div className="room-footer game-footer">
        <button type="button" className="ghost-button full-button" onClick={onExit} disabled={busy}>
          <LogOut size={15} /> {finished || cancelled ? t.newGame : t.back}
        </button>
        {finished ? (
          <Link className="primary-button full-button" href="/profile">
            <Swords size={16} /> {t.stats}
          </Link>
        ) : null}
        {!finished ? <p className="muted-copy game-footer-note">{t.keepSeat}</p> : null}
      </div>
    </>
  );
}

/**
 * The single biggest complaint about the match was "I had no idea what was
 * happening". This states the rule of the current phase, says whether the turn
 * is yours, and surfaces the newest chronicle line — which is what actually
 * explains what just happened.
 */
function PhaseGuide({
  lobby,
  myRole,
  canAct,
}: {
  lobby: LobbyView;
  myRole?: GameRole;
  canAct: boolean;
}) {
  const { t, language } = useApp();
  const night = lobby.phase === "night";
  // `getEvents` returns events ordered by `id DESC`, so index 0 is the newest.
  const newest = lobby.events[0] ?? null;

  return (
    <section className={`phase-guide guide-${night ? "night" : "day"}`}>
      <div className="guide-head">
        <span className="guide-title">
          {lobby.me.alive ? (night ? t.guideNightTitle : t.guideDayTitle) : t.guideSpectatorTitle}
        </span>
        {canAct ? (
          <span className="guide-badge is-yours">
            <span className="guide-pulse" aria-hidden="true" />
            {t.yourMove}
          </span>
        ) : null}
      </div>
      <p className="guide-body">
        {!lobby.me.alive
          ? t.guideSpectatorBody
          : night
            ? myRole === "mafia"
              ? t.taskMafiaNight
              : myRole === "doctor"
                ? t.taskDoctorNight
                : myRole === "detective"
                  ? t.taskDetectiveNight
                  : t.taskCitizenNight
            : t.taskDayVote}
      </p>

      {canAct ? (
        <p className="guide-step">
          <strong>{night ? t.choose : t.chooseVote}</strong>
        </p>
      ) : lobby.me.actionDone ? (
        <p className="guide-step is-waiting">
          <Check size={14} />
          <span>
            <strong>{t.yourActionSent}</strong> — {t.yourActionSentBody}
          </span>
        </p>
      ) : !night && lobby.me.alive ? (
        <p className="guide-step is-waiting">
          <Vote size={14} />
          <span>
            <strong>{t.votesComing}</strong> — {t.votesComingBody}
          </span>
        </p>
      ) : null}

      {newest ? (
        <div className={`guide-latest latest-${newest.kind}`} key={newest.id}>
          <span className="latest-tag">{latestTagFor(newest.kind, night, t)}</span>
          <span>{translateEvent(newest.key, newest.params, language)}</span>
        </div>
      ) : null}
    </section>
  );
}

function QuickHelpModal({ onClose }: { onClose: () => void }) {
  const { t } = useApp();
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="create-modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-heading">
        <div className="modal-heading">
          <div>
            <p className="eyebrow">{t.title}</p>
            <h2 id="help-heading">{t.quickHelp}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t.close}>
            <X size={18} />
          </button>
        </div>

        <ol className="help-steps">
          <li>
            <span className="help-step-icon is-night"><Moon size={16} /></span>
            <div>
              <strong>{t.step1Title}</strong>
              <p>{t.step1Body}</p>
            </div>
          </li>
          <li>
            <span className="help-step-icon is-day"><Sun size={16} /></span>
            <div>
              <strong>{t.step2Title}</strong>
              <p>{t.step2Body}</p>
            </div>
          </li>
          <li>
            <span className="help-step-icon is-win"><Trophy size={16} /></span>
            <div>
              <strong>{t.step3Title}</strong>
              <p>{t.step3Body}</p>
            </div>
          </li>
        </ol>

        <button type="button" className="primary-button full-button" onClick={onClose}>
          {t.gotIt}
        </button>
      </section>
    </div>
  );
}

function TableComposition({ count }: { count: number }) {
  const { t } = useApp();
  const mafia = RULES.mafiaFor(count);
  const doctor = RULES.doctorCount;
  const detective = RULES.detectiveCount;
  const citizens = Math.max(1, count - mafia - doctor - detective);
  return (
    <div className="role-comp" aria-label={t.rolesInGame}>
      <span className="role-comp-label">{t.rolesInGame}:</span>
      <span className="role-comp-chip is-mafia">
        <Skull size={12} /> {t.mafia} <b>{mafia}</b>
      </span>
      <span className="role-comp-chip is-doctor">
        <Shield size={12} /> {t.doctor} <b>{doctor}</b>
      </span>
      <span className="role-comp-chip is-detective">
        <Sparkles size={12} /> {t.detective} <b>{detective}</b>
      </span>
      <span className="role-comp-chip is-citizen">
        <UsersRound size={12} /> {t.citizen} <b>{citizens}</b>
      </span>
    </div>
  );
}

/**
 * Labels the surfaced line honestly: only eliminations and saves are a
 * "result", and labelling every line "night result" made the panel read as
 * noise rather than news.
 */
function latestTagFor(
  kind: string,
  night: boolean,
  t: ReturnType<typeof useApp>["t"],
): string {
  if (kind === "elimination") return night ? t.nightResultHeading : t.dayResultHeading;
  if (kind === "saved") return t.savedSomebody;
  if (kind === "result") return t.finished;
  return t.events;
}

function PlayerRow({
  seat,
  isMe,
  revealRole,
  isAlly,
}: {
  seat: SeatView;
  isMe: boolean;
  revealRole: boolean;
  isAlly: boolean;
}) {
  const { t } = useApp();
  return (
    <div
      className={`game-player${seat.alive ? "" : " is-dead"}${isMe ? " is-me" : ""}${
        isAlly ? " is-ally" : ""
      }`}
    >
      <Avatar name={seat.name} avatar={seat.avatar} size="small" />
      <span className="player-name" title={seat.name}>
        {seat.name}
        {seat.isBot ? <span className="ai-badge">{t.aiBadge}</span> : null}
        {seat.host ? <Crown size={11} className="player-crown" /> : null}
        {isMe ? <em className="player-you">{t.me}</em> : null}
      </span>
      <span className="player-state">{seat.alive ? t.alive : t.dead}</span>
      {revealRole && seat.role ? (
        <span className={`revealed-role role-${seat.role}`}>{roleLabel(seat.role, t)}</span>
      ) : null}
    </div>
  );
}

/** Tiny WebAudio blip — no asset downloads, respects the user gesture rules. */
function playPhaseCue(phase: string) {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.value = phase === "night" ? 180 : phase === "day" ? 420 : 660;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.42);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
    osc.onended = () => void ctx.close();
  } catch {
    /* audio is optional */
  }
}
