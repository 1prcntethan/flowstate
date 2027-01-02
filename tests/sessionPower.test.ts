import { describe, expect, it } from "vitest";
import {
  SLEEP_END_MS,
  applyPowerEvent,
  initialPowerHold,
  powerActionPausesClock,
  sessionClockPaused,
} from "../src/sessionPower";

describe("session power hold", () => {
  it("pauses on lock and continues on unlock", () => {
    const locked = applyPowerEvent(initialPowerHold(), { type: "lock" });
    expect(locked.action).toEqual({ type: "pause" });
    expect(sessionClockPaused(locked.hold)).toBe(true);
    const unlocked = applyPowerEvent(locked.hold, { type: "unlock" });
    expect(unlocked.action).toEqual({ type: "continue" });
    expect(sessionClockPaused(unlocked.hold)).toBe(false);
  });

  it("continues after a short sleep and ends after 30 minutes", () => {
    const asleep = applyPowerEvent(initialPowerHold(), { type: "suspend", atMs: 1_000 });
    expect(asleep.action).toEqual({ type: "pause" });
    const short = applyPowerEvent(asleep.hold, { type: "resume", atMs: 1_000 + SLEEP_END_MS - 1 });
    expect(short.action).toEqual({ type: "continue" });

    const again = applyPowerEvent(initialPowerHold(), { type: "suspend", atMs: 5_000 });
    const long = applyPowerEvent(again.hold, { type: "resume", atMs: 5_000 + SLEEP_END_MS });
    expect(long.action).toEqual({ type: "end-sleep", endedAtMs: 5_000 });
  });

  it("checkpoints a shutdown without pausing the session clock", () => {
    expect(powerActionPausesClock("checkpoint")).toBe(false);
    expect(powerActionPausesClock("pause")).toBe(true);
    expect(powerActionPausesClock("continue")).toBe(false);
  });

  it("stays paused when sleep ends while the screen is still locked", () => {
    const locked = applyPowerEvent(initialPowerHold(), { type: "lock" });
    const asleep = applyPowerEvent(locked.hold, { type: "suspend", atMs: 10_000 });
    expect(asleep.action).toEqual({ type: "none" });
    const resumed = applyPowerEvent(asleep.hold, { type: "resume", atMs: 10_000 + 60_000 });
    expect(resumed.action).toEqual({ type: "none" });
    expect(sessionClockPaused(resumed.hold)).toBe(true);
    const unlocked = applyPowerEvent(resumed.hold, { type: "unlock" });
    expect(unlocked.action).toEqual({ type: "continue" });
  });
});
