"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HeartPulse, Moon, Scale, Skull, Sparkles, Sun, Trophy, X } from "lucide-react";
import type { GameEventView, GameRole, GameWinner } from "@/lib/types";

/**
 * Full-screen dramatisation of a match event.
 *
 * The complaint that prompted this was "during a match nobody understands what
 * is happening". The chronicle line alone does not land: a player eliminated
 * while you were asleep just quietly turned grey. Each significant event now
 * gets a short, deliberate animation — the rope drops, the doctor pulls back a
 * life, night falls — and it is keyed on the event id so it fires once.
 */

export type MomentKind = "elimination" | "saved" | "standoff" | "phase" | "result" | "reveal";

const MOMENT_FOR_KEY: Record<string, MomentKind> = {
  "event.mafiaKill": "elimination",
  "event.eliminatedByVote": "elimination",
  "event.doctorSaved": "saved",
  "event.voteTie": "standoff",
  "event.mafiaDisagreement": "standoff",
  "event.nightNoKill": "standoff",
  "event.dayBreaks": "phase",
  "event.nightFalls": "phase",
  "event.gameStarted": "phase",
  "event.mafiaWin": "result",
  "event.townWin": "result",
};

export function momentKindFor(event: GameEventView): MomentKind | null {
  return MOMENT_FOR_KEY[event.key] ?? null;
}

/** How long each beat stays on screen (auto-dismisses without needing X). */
const DURATION: Record<MomentKind, number> = {
  elimination: 3000,
  saved: 3000,
  standoff: 3000,
  phase: 3000,
  result: 3500,
  reveal: 3000,
};

export function GameMoment({
  event,
  caption,
  onDone,
}: {
  event: GameEventView;
  caption: string;
  onDone: () => void;
}) {
  const kind = momentKindFor(event);
  // Keep latest callback in a ref so parent re-renders / polling ticks never
  // restart the auto-dismiss timer.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (!kind) return;
    const timer = window.setTimeout(() => onDoneRef.current(), DURATION[kind]);
    return () => window.clearTimeout(timer);
  }, [kind, event.id]);

  if (!kind) return null;
  const phase = event.phase === "night" ? "night" : "day";
  const victim = typeof event.params.player === "string" ? event.params.player : undefined;
  const durationMs = DURATION[kind];

  return (
    <div
      className={`moment moment-${kind} moment-${phase}`}
      role="status"
      aria-live="polite"
      onClick={() => onDoneRef.current()}
    >
      <span className="moment-veil" aria-hidden="true" />
      <div className="moment-stage" aria-hidden="true">
        {kind === "elimination" ? <HangingRig name={victim} /> : null}
        {kind === "saved" ? <HealStage /> : null}
        {kind === "standoff" ? <StandoffStage /> : null}
        {kind === "phase" ? <PhaseStage phase={phase} /> : null}
        {kind === "result" ? (
          <ResultStage
            winner={
              event.params.winner === "mafia" || event.key === "event.mafiaWin" ? "mafia" : "town"
            }
          />
        ) : null}
      </div>
      <p className="moment-caption">
        <span className="moment-round">{event.round}</span>
        <span className="moment-text">{caption}</span>
      </p>
      <span className="moment-progress" aria-hidden="true">
        <i key={event.id} style={{ animationDuration: `${durationMs}ms` }} />
      </span>
      <button
        type="button"
        className="moment-skip"
        onClick={(e) => {
          e.stopPropagation();
          onDoneRef.current();
        }}
        aria-label="Skip"
      >
        <X size={14} />
      </button>
    </div>
  );
}

/**
 * The rope. Deliberately a cartoon silhouette rather than gore — the Mafia
 * tabletop tradition is a noose, and it reads instantly.
 */
function HangingRig({ name }: { name?: string }) {
  return (
    <div className="rig">
      <span className="rig-beam" />
      <span className="rig-rope" />
      <span className="rig-loop">
        <span className="rig-avatar">
          <Skull size={30} />
        </span>
      </span>
      <span className="rig-shadow" />
      <span className="rig-flash" />
      {name ? <span className="rig-name">{name}</span> : null}
    </div>
  );
}

/** The doctor pulls someone back from the drop. */
function HealStage() {
  return (
    <div className="heal">
      <span className="heal-ring heal-ring-1" />
      <span className="heal-ring heal-ring-2" />
      <span className="heal-core">
        <HeartPulse size={34} />
      </span>
      <span className="heal-spark heal-spark-1" />
      <span className="heal-spark heal-spark-2" />
      <span className="heal-spark heal-spark-3" />
    </div>
  );
}

/** Nothing happened — the tension beat. */
function StandoffStage() {
  return (
    <div className="standoff">
      <span className="standoff-eye">
        <Scale size={30} />
      </span>
    </div>
  );
}

function PhaseStage({ phase }: { phase: "night" | "day" }) {
  return (
    <div className={`phase-stage phase-stage-${phase}`}>
      {phase === "night" ? <Moon size={44} /> : <Sun size={44} />}
    </div>
  );
}

function ResultStage({ winner }: { winner: GameWinner }) {
  const mafia = winner === "mafia";
  return (
    <div className={`result-stage ${mafia ? "is-mafia" : "is-town"}`}>
      <span className="result-halo" />
      <Trophy size={44} />
    </div>
  );
}

/**
 * The player's own role, announced once at the start. Every role gets its own
 * colour, motion and icon so the first thing you read at night is unambiguous.
 */
export function RoleReveal({
  role,
  label,
  name,
  allies,
  alliesLabel,
  skipLabel,
  onDone,
}: {
  role: GameRole;
  label: string;
  name: string;
  allies: string[];
  alliesLabel: string;
  skipLabel: string;
  onDone: () => void;
}) {
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(() => onDoneRef.current(), DURATION.reveal);
    return () => window.clearTimeout(timer);
  }, [role]);

  return (
    <div className={`role-reveal role-reveal-${role}`} onClick={() => onDoneRef.current()}>
      <span className="reveal-sweep" aria-hidden="true" />
      <div className="reveal-body">
        <span className="reveal-orb">
          <RoleGlyph role={role} />
        </span>
        <small>{label}</small>
        <strong>{name}</strong>
        {allies.length > 0 ? (
          <em>
            {alliesLabel}: {allies.join(", ")}
          </em>
        ) : null}
      </div>
      <button type="button" className="reveal-skip" onClick={onDone}>
        <Sparkles size={13} /> {skipLabel}
      </button>
    </div>
  );
}

export function RoleGlyph({ role }: { role: GameRole }) {
  if (role === "mafia") return <span className="glyph glyph-mafia">M</span>;
  if (role === "doctor") return <span className="glyph glyph-doctor">+</span>;
  if (role === "detective") return <span className="glyph glyph-detective">?</span>;
  return <span className="glyph glyph-citizen">C</span>;
}

/**
 * Ambient screen treatment while a night phase is running. Only the roles that
 * actually act at night get an effect — a citizen gets nothing, because they are
 * asleep and there is nothing to see.
 */
export function RoleAmbience({
  role,
  phase,
  active,
}: {
  role?: GameRole;
  phase: "night" | "day";
  active: boolean;
}) {
  if (!active || !role || role === "citizen") return null;
  return (
    <div className={`ambience ambience-${role} ambience-${phase}`} aria-hidden="true">
      <span className="ambience-wash" />
      <span className="ambience-vignette" />
      {role === "mafia" ? <span className="ambience-pulse" /> : null}
      {role === "detective" ? <span className="ambience-scan" /> : null}
    </div>
  );
}

/**
 * Picks the newest event that has a dramatic beat and hasn't been shown yet.
 *
 * This adjusts state during render rather than in an effect: the input is a
 * prop that changes over time, and this is React's supported pattern for
 * deriving state from it without a cascading second render.
 */
export function useMomentEvent(events: GameEventView[]) {
  const [lastSeenId, setLastSeenId] = useState<number>(0);
  const [activeId, setActiveId] = useState<number | null>(null);
  const lastId = events.reduce((max, event) => Math.max(max, event.id), 0);

  if (lastId > lastSeenId) {
    setLastSeenId(lastId);
    const latest = events.find((event) => event.id === lastId);
    if (latest && momentKindFor(latest)) {
      setActiveId(latest.id);
    }
  }

  const clear = useCallback(() => setActiveId(null), []);
  const moment = activeId !== null ? events.find((event) => event.id === activeId) ?? null : null;
  return { moment, clear };
}