"use client";

import { useEffect, useState } from "react";

/**
 * A ticking clock for the current phase.
 *
 * The server owns the deadline (`phaseEndsAt` on `LobbyView`); this only reads
 * it. `RULES.nightSeconds` / `daySeconds` were already enforced server-side but
 * were never shown, which is exactly why a phase felt like it hung with nothing
 * happening.
 *
 * `now` is held in state and only advanced by the interval, so the render stays
 * pure — no setState inside an effect body.
 */
function useNow(active: boolean, intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs]);
  return now;
}

export function PhaseClock({
  endsAt,
  totalSeconds,
  phase,
}: {
  endsAt: string | null;
  totalSeconds: number;
  phase: "night" | "day";
}) {
  const now = useNow(Boolean(endsAt), 500);
  if (!endsAt || totalSeconds <= 0) return null;

  const left = Math.max(0, (new Date(endsAt).getTime() - now) / 1000);
  const ratio = Math.min(1, left / totalSeconds);
  const urgent = left <= 10;

  const circumference = 2 * Math.PI * 20;

  return (
    <div
      className={`phase-clock phase-clock-${phase}${urgent ? " is-urgent" : ""}`}
      role="timer"
    >
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle className="clock-track" cx="22" cy="22" r={20} />
        <circle
          className="clock-fill"
          cx="22"
          cy="22"
          r={20}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
        />
      </svg>
      <span className="clock-value">{Math.ceil(left)}</span>
    </div>
  );
}

/** Bars that drain with the phase — readable even when the number is ignored. */
export function PhaseBar({
  endsAt,
  totalSeconds,
  phase,
}: {
  endsAt: string | null;
  totalSeconds: number;
  phase: "night" | "day";
}) {
  const now = useNow(Boolean(endsAt), 1000);
  if (!endsAt || totalSeconds <= 0) return null;

  const left = Math.max(0, (new Date(endsAt).getTime() - now) / 1000);
  const ratio = Math.min(1, left / totalSeconds);

  return (
    <div
      className={`phase-bar phase-bar-${phase}${ratio <= 0.2 ? " is-urgent" : ""}`}
      role="presentation"
    >
      <span style={{ width: `${Math.round(ratio * 100)}%` }} />
    </div>
  );
}