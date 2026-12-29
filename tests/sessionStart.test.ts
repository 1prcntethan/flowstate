import { beforeEach, describe, expect, it } from "vitest";
import {
  SESSION_START_TIMING,
  armSessionStart,
  finishSessionStart,
  rememberSessionStartSources,
  readSessionStartSources,
  resetSessionStartForTests,
  sessionStartArmed,
  takeSessionStartMotion,
} from "../src/sessionStart";

describe("session start transition lifecycle", () => {
  beforeEach(() => {
    resetSessionStartForTests();
  });

  it("plays only after the form arms a start", () => {
    expect(takeSessionStartMotion()).toBe(false);
    expect(armSessionStart()).toBe(true);
    expect(sessionStartArmed()).toBe(true);
    expect(takeSessionStartMotion()).toBe(true);
  });

  it("ignores a second start while the first is armed", () => {
    expect(armSessionStart()).toBe(true);
    expect(armSessionStart()).toBe(false);
    expect(takeSessionStartMotion()).toBe(true);
    expect(takeSessionStartMotion()).toBe(false);
  });

  it("does not replay the motion after it has been consumed", () => {
    expect(armSessionStart()).toBe(true);
    expect(takeSessionStartMotion()).toBe(true);
    expect(takeSessionStartMotion()).toBe(false);
    finishSessionStart();
    expect(sessionStartArmed()).toBe(false);
    expect(takeSessionStartMotion()).toBe(false);
  });

  it("clears captured form geometry when the transition finishes", () => {
    rememberSessionStartSources({
      button: { left: 10, top: 20, width: 100, height: 60 },
      durationLabel: "45m",
      durationMinutes: 45,
      duration: { left: 12, top: 40, width: 48, height: 28 },
      subjects: [],
      tasks: [],
    });
    expect(readSessionStartSources()?.durationMinutes).toBe(45);
    finishSessionStart();
    expect(readSessionStartSources()).toBeNull();
  });

  it("keeps the transition near one second, with a shorter reduced-motion fade", () => {
    expect(SESSION_START_TIMING.totalMs).toBeGreaterThanOrEqual(900);
    expect(SESSION_START_TIMING.totalMs).toBeLessThanOrEqual(1100);
    expect(SESSION_START_TIMING.revealMs).toBeLessThan(SESSION_START_TIMING.totalMs);
    expect(SESSION_START_TIMING.waveRevealMs).toBeLessThan(SESSION_START_TIMING.revealMs);
    expect(SESSION_START_TIMING.reducedMs).toBeLessThan(SESSION_START_TIMING.totalMs);
    expect(SESSION_START_TIMING.reducedRevealMs).toBeLessThan(SESSION_START_TIMING.reducedMs);
  });
});
