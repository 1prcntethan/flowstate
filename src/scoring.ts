export type CheckLabel = "on_task" | "off_task" | "ambiguous";

export type SmoothState = {
  window: CheckLabel[];
  recorded: CheckLabel | null;
};

/**
 * Delay only an on-task to off-task drop, using the majority of the last 3
 * raw checks. Recovery from off-task or ambiguous to on-task is immediate.
 * The first check is recorded as itself.
 */
export function smoothCheck(
  state: SmoothState,
  raw: CheckLabel,
): { label: CheckLabel; state: SmoothState } {
  const window = [...state.window, raw].slice(-3);
  if (state.recorded === null) {
    return { label: raw, state: { window, recorded: raw } };
  }
  if (!(state.recorded === "on_task" && raw === "off_task")) {
    return { label: raw, state: { window, recorded: raw } };
  }
  const counts: Record<CheckLabel, number> = { on_task: 0, off_task: 0, ambiguous: 0 };
  for (const label of window) counts[label] += 1;
  const labels: CheckLabel[] = ["on_task", "off_task", "ambiguous"];
  const best = Math.max(...labels.map((label) => counts[label]));
  const leaders = labels.filter((label) => counts[label] === best);
  const recorded = leaders.length === 1 ? leaders[0] : state.recorded;
  return { label: recorded, state: { window, recorded } };
}

export const CHECK_WEIGHT: Record<CheckLabel, number> = {
  on_task: 1,
  ambiguous: 0.5,
  off_task: 0,
};

/**
 * Inclusive whole seconds. Each check draws again, so the gap is not a fixed
 * 10 seconds. Overtime uses the same draw. The delay is not logged.
 */
export const CHECK_INTERVAL_MIN_MS = 60_000;
export const CHECK_INTERVAL_MAX_MS = 150_000;

/** Model-ready badge only. This is not a screen check. */
export const MODEL_READY_POLL_MS = 10_000;

/** No keyboard or mouse for this long opens the "Still studying?" prompt. */
export const AFK_IDLE_SEC = 5 * 60;

/** How long the prompt stays up before unanswered checks count as off task. */
export const AFK_PROMPT_MS = 60_000;

/** Idle is sampled on this cadence so the prompt can close at 60 seconds. */
export const AFK_POLL_MS = 1_000;

export type AfkPhase = "active" | "prompt" | "away";

export type AfkState = {
  phase: AfkPhase;
  promptStartedAtMs: number | null;
  /** After an answer, ignore a stale idle reading until input is visible. */
  suppressUntilActive: boolean;
};

export const initialAfkState: AfkState = {
  phase: "active",
  promptStartedAtMs: null,
  suppressUntilActive: false,
};

/**
 * Away checks are off task and are not sent for classification, so a cached
 * screen label cannot be reused. A classify call that does carry away:true
 * is also refused by the sidecar shortcut.
 */
export function afkCheckAction(state: AfkState): "classify" | "off_task" {
  return state.phase === "away" ? "off_task" : "classify";
}

export function answerAfkPrompt(state: AfkState): AfkState {
  if (state.phase !== "prompt") return state;
  return { phase: "active", promptStartedAtMs: null, suppressUntilActive: true };
}

export function stepAfk(state: AfkState, nowMs: number, idleSec: number): AfkState {
  if (state.suppressUntilActive) {
    if (idleSec < AFK_IDLE_SEC) return initialAfkState;
    return state.phase === "active" ? state : { ...state, phase: "active", promptStartedAtMs: null };
  }
  if (state.phase === "active") {
    if (idleSec >= AFK_IDLE_SEC) {
      return { phase: "prompt", promptStartedAtMs: nowMs, suppressUntilActive: false };
    }
    return state;
  }
  if (state.phase === "prompt") {
    const started = state.promptStartedAtMs ?? nowMs;
    if (idleSec < AFK_IDLE_SEC) return initialAfkState;
    if (nowMs - started >= AFK_PROMPT_MS) {
      return { phase: "away", promptStartedAtMs: null, suppressUntilActive: false };
    }
    if (state.promptStartedAtMs === started) return state;
    return { phase: "prompt", promptStartedAtMs: started, suppressUntilActive: false };
  }
  if (idleSec < AFK_IDLE_SEC) return initialAfkState;
  return state;
}

const CHECK_INTERVAL_STEP_MS = 1_000;

export type CheckInterval = { minMs: number; maxMs: number };

/** Classify may wait on an 8 second OCR cap plus the embedding. */
export const CLASSIFY_TIMEOUT_MS = 20_000;

/** Session start and end do not capture the screen. */
export const SESSION_TIMEOUT_MS = 8_000;

const SHORT_SESSION_INTERVAL: CheckInterval = { minMs: 40_000, maxMs: 80_000 };
const MEDIUM_SESSION_INTERVAL: CheckInterval = { minMs: 50_000, maxMs: 115_000 };
const LONG_SESSION_INTERVAL: CheckInterval = {
  minMs: CHECK_INTERVAL_MIN_MS,
  maxMs: CHECK_INTERVAL_MAX_MS,
};

/**
 * On-task and break-overtime draws follow the planned session length.
 * A non-positive or non-finite length keeps the 60–150 second range.
 */
export function checkIntervalForDuration(durationMinutes: number): CheckInterval {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return LONG_SESSION_INTERVAL;
  if (durationMinutes <= 30) return SHORT_SESSION_INTERVAL;
  if (durationMinutes < 60) return MEDIUM_SESSION_INTERVAL;
  return LONG_SESSION_INTERVAL;
}

/** Uniform over the inclusive second range. The default is 60, 61, …, 150 seconds. */
export function nextCheckDelayMs(
  random: () => number = Math.random,
  interval: CheckInterval = { minMs: CHECK_INTERVAL_MIN_MS, maxMs: CHECK_INTERVAL_MAX_MS },
): number {
  const minMs = interval.minMs;
  const maxMs = Math.max(minMs, interval.maxMs);
  const steps = Math.round((maxMs - minMs) / CHECK_INTERVAL_STEP_MS) + 1;
  const index = Math.min(steps - 1, Math.max(0, Math.floor(random() * steps)));
  return minMs + index * CHECK_INTERVAL_STEP_MS;
}

export const POINT_SCALE = 10;
export const BASE_RATE = 1;
export const BONUS_MULTIPLIER = 1.3;
export const BONUS_THRESHOLD_MIN = 45;

const RAMP_START = 95;
const RAMP_END = 99;
const RAMP_START_MULT = 1;
const RAMP_END_MULT = 1.3;
const PERFECT_MULT = 1.5;

/**
 * Incomplete-todo coin penalty is an open question.
 * Disabled (0) until the owner sets another value. Do not apply it in the coin formula.
 */
export const INCOMPLETE_TODO_COIN_PENALTY = 0;

export function elapsedMinutes(totalSeconds: number, timeLeftSeconds: number): number {
  return (totalSeconds - timeLeftSeconds) / 60;
}

/** Weighted share of recorded checks, 0–100. Null when nothing was recorded. */
export function focusPercent(checks: readonly { label: CheckLabel }[]): number | null {
  if (checks.length === 0) return null;
  const weighted = checks.reduce((sum, check) => sum + CHECK_WEIGHT[check.label], 0);
  return Math.round((weighted / checks.length) * 100);
}

/** Existing square-root curve. `focus` is the 0–100 weighted share. */
export function curveScore(focus: number): number {
  return Math.round(Math.sqrt(focus / 100) * 100);
}

export function focusMultiplier(curvedScore: number): number {
  if (curvedScore >= 100) return PERFECT_MULT;
  if (curvedScore <= RAMP_START) return RAMP_START_MULT;
  const clamped = Math.min(curvedScore, RAMP_END);
  return (
    RAMP_START_MULT +
    ((clamped - RAMP_START) / (RAMP_END - RAMP_START)) * (RAMP_END_MULT - RAMP_START_MULT)
  );
}

/** Tracking-off sessions still earn from duration, at a sharply reduced rate. */
export const UNTRACKED_SCORE = 10;

/** Coins from the curved score. Identical to the previous in-component formula. */
export function pointsFromScore(curvedScore: number, elapsed: number): number {
  const basePoints =
    elapsed <= BONUS_THRESHOLD_MIN
      ? elapsed * BASE_RATE
      : BONUS_THRESHOLD_MIN * BASE_RATE +
        (elapsed - BONUS_THRESHOLD_MIN) * BASE_RATE * BONUS_MULTIPLIER;
  return Math.max(
    0,
    Math.round(basePoints * (curvedScore / 100) * focusMultiplier(curvedScore) * POINT_SCALE),
  );
}

export function pointsFromUntracked(elapsed: number): number {
  return pointsFromScore(UNTRACKED_SCORE, elapsed);
}

export type SessionScore =
  | {
      noData: true;
      focusPercent: null;
      curvedScore: null;
      pointsEarned: 0;
      breakPenalty: 0;
    }
  | {
      noData: false;
      focusPercent: number;
      curvedScore: number;
      pointsEarned: number;
      breakPenalty: 0;
    };

export function scoreSession(
  checks: readonly { label: CheckLabel }[],
  elapsed: number,
): SessionScore {
  const focus = focusPercent(checks);
  if (focus === null) {
    return {
      noData: true,
      focusPercent: null,
      curvedScore: null,
      pointsEarned: 0,
      breakPenalty: 0,
    };
  }
  const curved = curveScore(focus);
  return {
    noData: false,
    focusPercent: focus,
    curvedScore: curved,
    pointsEarned: pointsFromScore(curved, elapsed),
    breakPenalty: 0,
  };
}

export function scoreUntrackedSession(elapsed: number): SessionScore {
  return {
    noData: false,
    focusPercent: 0,
    curvedScore: 0,
    pointsEarned: pointsFromUntracked(elapsed),
    breakPenalty: 0,
  };
}

/**
 * On-task when the average weight is at least ambiguous (0.5).
 * Null when there are no checks. Uses every recorded check, not only the latest.
 */
export function mostlyOnTask(checks: readonly { label: CheckLabel }[]): boolean | null {
  if (checks.length === 0) return null;
  const weighted = checks.reduce((sum, check) => sum + CHECK_WEIGHT[check.label], 0);
  return weighted / checks.length >= 0.5;
}

export function overtimeCheck(): { label: "ambiguous"; text: string } {
  return { label: "ambiguous", text: "Break overtime" };
}

/**
 * The session clock runs during a break, allotted or overtime, and the
 * session ends at zero either way. Tests and ActiveSession both read this.
 */
export const SESSION_CLOCK_PAUSES_ON_BREAK = false;

export type CaptureGate = "study" | "allotted-break" | "overtime";

/**
 * Study records screen checks. Allotted break records nothing.
 * Overtime is strict: the second the limit is reached is still allotted.
 * A break with no limit never becomes overtime.
 */
export function captureGate(
  onBreak: boolean,
  breakElapsedSeconds: number,
  breakLimitSeconds: number | null,
): CaptureGate {
  if (!onBreak) return "study";
  if (breakLimitSeconds !== null && breakElapsedSeconds > breakLimitSeconds) {
    return "overtime";
  }
  return "allotted-break";
}

export type SessionClock = {
  timeLeftSeconds: number;
  onBreak: boolean;
  breakElapsedSeconds: number;
  breakLimitSeconds: number | null;
  checks?: readonly { label: CheckLabel }[];
};

export type SessionClockResult = {
  timeLeftSeconds: number;
  breakElapsedSeconds: number;
  ended: boolean;
  checks: { label: CheckLabel; text?: string }[];
  breakPenalty: 0;
};

/**
 * Advance the session by whole seconds.
 * The clock moves while `SESSION_CLOCK_PAUSES_ON_BREAK` is false.
 * Allotted break appends no checks. Continuous overtime appends one
 * ambiguous check per drawn delay, starting a full draw after overtime
 * begins. Each check draws again. Ending the session drops a partial draw.
 */
export function advanceSessionClock(
  start: SessionClock,
  seconds: number,
  random: () => number = Math.random,
): SessionClockResult {
  let timeLeft = start.timeLeftSeconds;
  let breakElapsed = start.breakElapsedSeconds;
  const checks: { label: CheckLabel; text?: string }[] = [...(start.checks ?? [])];
  if (timeLeft <= 0 || seconds <= 0) {
    return {
      timeLeftSeconds: timeLeft,
      breakElapsedSeconds: breakElapsed,
      ended: timeLeft <= 0,
      checks,
      breakPenalty: 0,
    };
  }

  let inOvertime =
    captureGate(start.onBreak, breakElapsed, start.breakLimitSeconds) === "overtime";
  let msUntilOvertimeCheck = inOvertime ? nextCheckDelayMs(random) : 0;
  let ended = false;

  for (let step = 0; step < seconds && !ended; step += 1) {
    if (!(SESSION_CLOCK_PAUSES_ON_BREAK && start.onBreak)) {
      timeLeft -= 1;
    }
    if (start.onBreak) breakElapsed += 1;

    const nowOvertime =
      captureGate(start.onBreak, breakElapsed, start.breakLimitSeconds) === "overtime";
    if (nowOvertime) {
      if (!inOvertime) {
        inOvertime = true;
        msUntilOvertimeCheck = nextCheckDelayMs(random);
      } else {
        msUntilOvertimeCheck -= 1000;
        if (msUntilOvertimeCheck <= 0) {
          checks.push(overtimeCheck());
          msUntilOvertimeCheck += nextCheckDelayMs(random);
        }
      }
    } else {
      inOvertime = false;
    }

    if (timeLeft <= 0) ended = true;
  }

  return {
    timeLeftSeconds: timeLeft,
    breakElapsedSeconds: breakElapsed,
    ended,
    checks,
    breakPenalty: 0,
  };
}
