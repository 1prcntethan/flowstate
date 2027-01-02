export const SLEEP_END_MS = 30 * 60 * 1000;
export const SLEEP_END_NOTICE = "Your session ended because your computer was asleep.";

export type PowerHold = {
  locked: boolean;
  suspended: boolean;
  suspendedAtMs: number | null;
};

export type PowerEvent =
  | { type: "lock" }
  | { type: "unlock" }
  | { type: "suspend"; atMs: number }
  | { type: "resume"; atMs: number };

export type PowerAction =
  | { type: "pause" }
  | { type: "continue" }
  | { type: "end-sleep"; endedAtMs: number }
  | { type: "none" };

export function initialPowerHold(): PowerHold {
  return { locked: false, suspended: false, suspendedAtMs: null };
}

export function sessionClockPaused(hold: PowerHold): boolean {
  return hold.locked || hold.suspended;
}

export function powerActionPausesClock(action: "pause" | "continue" | "checkpoint" | "end-sleep"): boolean {
  return action === "pause";
}

export function applyPowerEvent(
  hold: PowerHold,
  event: PowerEvent,
): { hold: PowerHold; action: PowerAction } {
  if (event.type === "lock") {
    const alreadyPaused = sessionClockPaused(hold);
    return {
      hold: { ...hold, locked: true },
      action: alreadyPaused ? { type: "none" } : { type: "pause" },
    };
  }
  if (event.type === "suspend") {
    const alreadyPaused = sessionClockPaused(hold);
    return {
      hold: {
        ...hold,
        suspended: true,
        suspendedAtMs: hold.suspendedAtMs ?? event.atMs,
      },
      action: alreadyPaused ? { type: "none" } : { type: "pause" },
    };
  }
  if (event.type === "unlock") {
    const next = { ...hold, locked: false };
    if (!hold.locked || next.suspended) return { hold: next, action: { type: "none" } };
    return { hold: next, action: { type: "continue" } };
  }
  if (!hold.suspended) {
    return { hold: { ...hold, suspended: false, suspendedAtMs: null }, action: { type: "none" } };
  }
  const endedAtMs = hold.suspendedAtMs ?? event.atMs;
  const next = { ...hold, suspended: false, suspendedAtMs: null };
  if (event.atMs - endedAtMs >= SLEEP_END_MS) {
    return { hold: next, action: { type: "end-sleep", endedAtMs } };
  }
  if (next.locked) return { hold: next, action: { type: "none" } };
  return { hold: next, action: { type: "continue" } };
}
