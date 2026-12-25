import { describe, expect, it } from "vitest";
import {
  CHECK_INTERVAL_MAX_MS,
  CHECK_INTERVAL_MIN_MS,
  CHECK_WEIGHT,
  INCOMPLETE_TODO_COIN_PENALTY,
  MODEL_READY_POLL_MS,
  SESSION_CLOCK_PAUSES_ON_BREAK,
  advanceSessionClock,
  captureGate,
  curveScore,
  elapsedMinutes,
  focusPercent,
  mostlyOnTask,
  AFK_IDLE_SEC,
  AFK_PROMPT_MS,
  afkCheckAction,
  answerAfkPrompt,
  initialAfkState,
  checkIntervalForDuration,
  nextCheckDelayMs,
  overtimeCheck,
  stepAfk,
  smoothCheck,
  pointsFromScore,
  pointsFromUntracked,
  scoreSession,
  scoreUntrackedSession,
} from "../src/scoring";

function sequence(values: number[]): () => number {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

describe("focus weights and curve", () => {
  it("weights on-task, ambiguous, and off-task", () => {
    expect(CHECK_WEIGHT.on_task).toBe(1);
    expect(CHECK_WEIGHT.ambiguous).toBe(0.5);
    expect(CHECK_WEIGHT.off_task).toBe(0);
  });

  it("returns null for no checks and never treats that as 100%", () => {
    expect(focusPercent([])).toBeNull();
    const scored = scoreSession([], 25);
    expect(scored.noData).toBe(true);
    expect(scored.pointsEarned).toBe(0);
    expect(scored.curvedScore).toBeNull();
    expect(scored.breakPenalty).toBe(0);
  });

  it("awards sharply reduced duration coins when tracking is off", () => {
    const tracked = pointsFromScore(100, 45);
    const untracked = pointsFromUntracked(45);
    expect(untracked).toBe(pointsFromScore(10, 45));
    expect(untracked).toBeGreaterThan(0);
    expect(untracked).toBeLessThan(tracked / 5);
    const scored = scoreUntrackedSession(45);
    expect(scored.noData).toBe(false);
    expect(scored.pointsEarned).toBe(untracked);
  });

  it("scores a full on-task session at 100 before and after the curve", () => {
    expect(focusPercent([{ label: "on_task" }, { label: "on_task" }])).toBe(100);
    expect(curveScore(100)).toBe(100);
  });

  it("scores all off-task as 0", () => {
    const scored = scoreSession([{ label: "off_task" }, { label: "off_task" }], 10);
    expect(scored.noData).toBe(false);
    if (!scored.noData) {
      expect(scored.focusPercent).toBe(0);
      expect(scored.curvedScore).toBe(0);
      expect(scored.pointsEarned).toBe(0);
    }
  });

  it("gives ambiguous checks half weight, including a single overtime check", () => {
    expect(focusPercent([{ label: "ambiguous" }])).toBe(50);
    expect(curveScore(50)).toBe(71);
    const overtime = overtimeCheck();
    expect(overtime.label).toBe("ambiguous");
    expect(CHECK_WEIGHT[overtime.label]).toBe(0.5);
    expect(CHECK_INTERVAL_MIN_MS).toBe(60_000);
    expect(CHECK_INTERVAL_MAX_MS).toBe(150_000);
    expect(nextCheckDelayMs(() => 0)).toBe(60_000);
    expect(nextCheckDelayMs(() => 0.999999)).toBe(150_000);
    expect(nextCheckDelayMs(() => 0, { minMs: 5_000, maxMs: 5_000 })).toBe(5_000);
    expect(nextCheckDelayMs(() => 0.999999, { minMs: 5_000, maxMs: 8_000 })).toBe(8_000);
    expect(MODEL_READY_POLL_MS).toBe(10_000);
    const fromOvertime = scoreSession([overtime], 0);
    const fromAmbiguous = scoreSession([{ label: "ambiguous" }], 0);
    expect(fromOvertime).toEqual(fromAmbiguous);
  });

  it("scales the check interval with session length", () => {
    expect(checkIntervalForDuration(20)).toEqual({ minMs: 40_000, maxMs: 80_000 });
    expect(checkIntervalForDuration(30)).toEqual({ minMs: 40_000, maxMs: 80_000 });
    expect(checkIntervalForDuration(0.5)).toEqual({ minMs: 40_000, maxMs: 80_000 });
    expect(checkIntervalForDuration(31)).toEqual({ minMs: 50_000, maxMs: 115_000 });
    expect(checkIntervalForDuration(45)).toEqual({ minMs: 50_000, maxMs: 115_000 });
    expect(checkIntervalForDuration(59)).toEqual({ minMs: 50_000, maxMs: 115_000 });
    expect(checkIntervalForDuration(60)).toEqual({ minMs: 60_000, maxMs: 150_000 });
    expect(checkIntervalForDuration(90)).toEqual({ minMs: 60_000, maxMs: 150_000 });
    expect(checkIntervalForDuration(0)).toEqual({ minMs: 60_000, maxMs: 150_000 });
    expect(checkIntervalForDuration(-1)).toEqual({ minMs: 60_000, maxMs: 150_000 });
    expect(checkIntervalForDuration(Number.NaN)).toEqual({ minMs: 60_000, maxMs: 150_000 });
    expect(checkIntervalForDuration(Number.POSITIVE_INFINITY)).toEqual({
      minMs: 60_000,
      maxMs: 150_000,
    });
    const short = checkIntervalForDuration(20);
    const medium = checkIntervalForDuration(45);
    const long = checkIntervalForDuration(90);
    expect(nextCheckDelayMs(() => 0, short)).toBe(40_000);
    expect(nextCheckDelayMs(() => 0.999999, short)).toBe(80_000);
    expect(nextCheckDelayMs(() => 0, medium)).toBe(50_000);
    expect(nextCheckDelayMs(() => 0.999999, medium)).toBe(115_000);
    expect(nextCheckDelayMs(() => 0, long)).toBe(60_000);
    expect(nextCheckDelayMs(() => 0.999999, long)).toBe(150_000);
    expect(nextCheckDelayMs(() => 0)).toBe(60_000);
    expect(nextCheckDelayMs(() => 0.999999)).toBe(150_000);
  });

  it("mixes weights before the square-root curve", () => {
    expect(focusPercent([{ label: "on_task" }, { label: "off_task" }])).toBe(50);
    expect(
      focusPercent([{ label: "on_task" }, { label: "ambiguous" }]),
    ).toBe(75);
    expect(curveScore(75)).toBe(87);
  });
});

describe("coins", () => {
  it("keeps the existing multipliers for a non-empty session", () => {
    expect(pointsFromScore(100, 10)).toBe(150);
    expect(pointsFromScore(100, 50)).toBe(773);
    expect(pointsFromScore(87, 10)).toBe(87);
  });

  it("does not apply an incomplete-todo penalty", () => {
    expect(INCOMPLETE_TODO_COIN_PENALTY).toBe(0);
    const earned = pointsFromScore(100, 10);
    expect(earned - INCOMPLETE_TODO_COIN_PENALTY * 3).toBe(earned);
  });

  it("reads elapsed from the current timer, not a stale zero", () => {
    expect(elapsedMinutes(25 * 60, 20 * 60)).toBe(5);
    expect(elapsedMinutes(25 * 60, 25 * 60)).toBe(0);
  });
});

describe("break clock", () => {
  const shortDelay = () => 0;
  const shortSeconds = CHECK_INTERVAL_MIN_MS / 1000;

  it("does not pause the session clock for a break", () => {
    expect(SESSION_CLOCK_PAUSES_ON_BREAK).toBe(false);
    expect(captureGate(false, 0, 300)).toBe("study");
    expect(captureGate(true, 300, 300)).toBe("allotted-break");
    expect(captureGate(true, 301, 300)).toBe("overtime");
    expect(captureGate(true, 999, null)).toBe("allotted-break");
  });

  it("keeps the session clock running through allotted break and records nothing", () => {
    const studied = [{ label: "on_task" as const }, { label: "off_task" as const }];
    const stepped = advanceSessionClock(
      {
        timeLeftSeconds: 50,
        onBreak: true,
        breakElapsedSeconds: 0,
        breakLimitSeconds: 300,
        checks: studied,
      },
      10,
    );
    expect(stepped.timeLeftSeconds).toBe(40);
    expect(stepped.breakElapsedSeconds).toBe(10);
    expect(stepped.ended).toBe(false);
    expect(stepped.checks).toEqual(studied);
    expect(stepped.breakPenalty).toBe(0);
    expect(scoreSession(stepped.checks, 10)).toEqual(scoreSession(studied, 10));
  });

  it("ends the session when the clock hits zero during an allotted break", () => {
    const total = 25 * 60;
    const studied = [{ label: "on_task" as const }, { label: "on_task" as const }];
    const stepped = advanceSessionClock(
      {
        timeLeftSeconds: total,
        onBreak: true,
        breakElapsedSeconds: 0,
        breakLimitSeconds: 30 * 60,
        checks: studied,
      },
      total + 10,
    );
    expect(stepped.ended).toBe(true);
    expect(stepped.timeLeftSeconds).toBe(0);
    expect(stepped.breakElapsedSeconds).toBe(total);
    expect(stepped.checks).toEqual(studied);
    expect(stepped.breakPenalty).toBe(0);
    const scored = scoreSession(stepped.checks, elapsedMinutes(total, stepped.timeLeftSeconds));
    expect(scored.noData).toBe(false);
    if (!scored.noData) {
      expect(scored.curvedScore).toBe(100);
      expect(scored.breakPenalty).toBe(0);
      expect(scored.pointsEarned).toBe(pointsFromScore(100, 25));
    }
  });

  it("inserts ambiguous checks on a fresh draw once a break is overtime", () => {
    const limit = 5;
    const clock = {
      timeLeftSeconds: 600,
      onBreak: true,
      breakElapsedSeconds: 0,
      breakLimitSeconds: limit,
    };
    const before = advanceSessionClock(clock, limit + shortSeconds, shortDelay);
    expect(before.checks).toEqual([]);

    const first = advanceSessionClock(clock, limit + shortSeconds + 1, shortDelay);
    expect(first.checks.map((check) => check.label)).toEqual(["ambiguous"]);
    expect(first.breakPenalty).toBe(0);

    const second = advanceSessionClock(clock, limit + shortSeconds * 2 + 1, shortDelay);
    expect(second.checks.map((check) => check.label)).toEqual(["ambiguous", "ambiguous"]);

    const mixed = advanceSessionClock(
      clock,
      limit + shortSeconds + CHECK_INTERVAL_MAX_MS / 1000 + 1,
      sequence([0, 0.999999]),
    );
    expect(mixed.checks).toHaveLength(2);
  });

  it("lets overtime checks drag the score down without a break coin penalty", () => {
    const studied = [{ label: "on_task" as const }, { label: "on_task" as const }];
    const stepped = advanceSessionClock(
      {
        timeLeftSeconds: 600,
        onBreak: true,
        breakElapsedSeconds: 6,
        breakLimitSeconds: 5,
        checks: studied,
      },
      shortSeconds * 2,
      shortDelay,
    );
    expect(stepped.checks.filter((check) => check.label === "ambiguous")).toHaveLength(2);
    const clean = scoreSession(studied, 10);
    const dragged = scoreSession(stepped.checks, 10);
    expect(clean.noData).toBe(false);
    expect(dragged.noData).toBe(false);
    if (!clean.noData && !dragged.noData) {
      expect(dragged.focusPercent).toBe(75);
      expect(dragged.curvedScore).toBeLessThan(clean.curvedScore);
      expect(dragged.breakPenalty).toBe(0);
      expect(dragged.pointsEarned).toBeGreaterThan(0);
    }
  });

  it("drops a partial overtime draw when the session expires mid-break", () => {
    const studied = [{ label: "on_task" as const }];
    const tooSoon = advanceSessionClock(
      {
        timeLeftSeconds: 12,
        onBreak: true,
        breakElapsedSeconds: 6,
        breakLimitSeconds: 5,
        checks: studied,
      },
      30,
      shortDelay,
    );
    expect(tooSoon.ended).toBe(true);
    expect(tooSoon.checks.filter((check) => check.label === "ambiguous")).toHaveLength(0);

    const stepped = advanceSessionClock(
      {
        timeLeftSeconds: shortSeconds + 10,
        onBreak: true,
        breakElapsedSeconds: 6,
        breakLimitSeconds: 5,
        checks: studied,
      },
      shortSeconds + 30,
      shortDelay,
    );
    expect(stepped.ended).toBe(true);
    expect(stepped.timeLeftSeconds).toBe(0);
    expect(stepped.checks.filter((check) => check.label === "ambiguous")).toHaveLength(1);
    expect(stepped.breakPenalty).toBe(0);
    const scored = scoreSession(stepped.checks, 12 / 60);
    expect(scored.breakPenalty).toBe(0);
    expect(scored.noData).toBe(false);
  });

  it("does not insert break checks or advance break time while studying", () => {
    const stepped = advanceSessionClock(
      {
        timeLeftSeconds: 30,
        onBreak: false,
        breakElapsedSeconds: 4,
        breakLimitSeconds: 5,
      },
      10,
    );
    expect(stepped.timeLeftSeconds).toBe(20);
    expect(stepped.breakElapsedSeconds).toBe(4);
    expect(stepped.checks).toEqual([]);
    expect(stepped.ended).toBe(false);
  });
});

describe("smoothing", () => {
  const empty = { window: [], recorded: null as null };

  it("opens the prompt at 5 minutes and continues when it is answered", () => {
    let state = stepAfk(initialAfkState, 0, AFK_IDLE_SEC - 1);
    expect(state.phase).toBe("active");
    expect(afkCheckAction(state)).toBe("classify");

    state = stepAfk(state, 1_000, AFK_IDLE_SEC);
    expect(state.phase).toBe("prompt");
    expect(afkCheckAction(state)).toBe("classify");

    state = stepAfk(state, 1_000 + AFK_PROMPT_MS - 1, AFK_IDLE_SEC + 50);
    expect(state.phase).toBe("prompt");

    state = answerAfkPrompt(state);
    expect(state.phase).toBe("active");
    expect(afkCheckAction(state)).toBe("classify");

    state = stepAfk(state, 2_000, AFK_IDLE_SEC + 80);
    expect(state.phase).toBe("active");
  });

  it("counts checks as off task after the prompt goes unanswered", () => {
    let state = stepAfk(initialAfkState, 5_000, AFK_IDLE_SEC);
    expect(state.phase).toBe("prompt");

    state = stepAfk(state, 5_000 + AFK_PROMPT_MS, AFK_IDLE_SEC + 60);
    expect(state.phase).toBe("away");
    expect(afkCheckAction(state)).toBe("off_task");

    state = stepAfk(state, 5_000 + AFK_PROMPT_MS + 1_000, AFK_IDLE_SEC + 61);
    expect(state.phase).toBe("away");
    expect(answerAfkPrompt(state).phase).toBe("away");
  });

  it("clears away when input resumes", () => {
    let state = stepAfk(initialAfkState, 0, AFK_IDLE_SEC);
    state = stepAfk(state, AFK_PROMPT_MS, AFK_IDLE_SEC + 60);
    expect(state.phase).toBe("away");

    state = stepAfk(state, AFK_PROMPT_MS + 1_000, 0);
    expect(state.phase).toBe("active");
    expect(afkCheckAction(state)).toBe("classify");

    const prompted = stepAfk(initialAfkState, 0, AFK_IDLE_SEC);
    expect(stepAfk(prompted, 10_000, 2).phase).toBe("active");
  });

  it("keeps a single stray off-task check from dropping an on-task session", () => {
    const first = smoothCheck(empty, "on_task");
    const stray = smoothCheck(first.state, "off_task");
    const still = smoothCheck(stray.state, "off_task");
    expect(first.label).toBe("on_task");
    expect(stray.label).toBe("on_task");
    expect(still.label).toBe("off_task");
    expect(still.state.window).toEqual(["on_task", "off_task", "off_task"]);
  });

  it("returns to on task immediately after an off-task stretch", () => {
    const first = smoothCheck(empty, "off_task");
    const recovered = smoothCheck(first.state, "on_task");
    expect(first.label).toBe("off_task");
    expect(recovered.label).toBe("on_task");
  });

  it("records ambiguous immediately instead of holding the previous on-task label", () => {
    const first = smoothCheck(empty, "on_task");
    const second = smoothCheck(first.state, "off_task");
    const third = smoothCheck(second.state, "ambiguous");
    expect(second.label).toBe("on_task");
    expect(third.label).toBe("ambiguous");
  });
});

describe("live status", () => {
  it("averages every check instead of trusting the latest one", () => {
    expect(mostlyOnTask([])).toBeNull();
    expect(
      mostlyOnTask([
        { label: "on_task" },
        { label: "on_task" },
        { label: "off_task" },
      ]),
    ).toBe(true);
    expect(mostlyOnTask([{ label: "off_task" }])).toBe(false);
    expect(mostlyOnTask([{ label: "ambiguous" }])).toBe(true);
  });
});
