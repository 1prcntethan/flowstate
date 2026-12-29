import { beforeEach, describe, expect, it } from "vitest";
import {
  bootOutcome,
  createIntroSnapshot,
  introAlreadyPlayed,
  reduceIntro,
  resetIntroLaunchForTests,
  takeDashboardEntrance,
  type IntroSnapshot,
} from "../src/startupIntro";

function play(snapshot: IntroSnapshot, events: Parameters<typeof reduceIntro>[1][]): IntroSnapshot {
  return events.reduce((current, event) => reduceIntro(current, event), snapshot);
}

describe("startup intro lifecycle", () => {
  beforeEach(() => {
    resetIntroLaunchForTests();
  });

  it("plays once per launch and stays done on later checks", () => {
    let snapshot = createIntroSnapshot(false);
    snapshot = play(snapshot, [
      { type: "boot", boot: "app" },
      { type: "drawFinished" },
      { type: "dockFinished" },
      { type: "revealFinished" },
    ]);
    expect(snapshot.phase).toBe("done");
    expect(introAlreadyPlayed()).toBe(true);
    expect(createIntroSnapshot(false).phase).toBe("done");
  });

  it("waits for boot before docking and keeps the wave in a waiting phase", () => {
    let snapshot = createIntroSnapshot(false);
    snapshot = reduceIntro(snapshot, { type: "drawFinished" });
    expect(snapshot.phase).toBe("waiting");
    expect(snapshot.boot).toBe("pending");
    snapshot = reduceIntro(snapshot, { type: "boot", boot: "pending" });
    expect(snapshot.phase).toBe("waiting");
    snapshot = reduceIntro(snapshot, { type: "boot", boot: "app" });
    expect(snapshot.phase).toBe("docking");
  });

  it("is skippable and does not arm the dashboard entrance", () => {
    let snapshot = createIntroSnapshot(false);
    snapshot = reduceIntro(snapshot, { type: "boot", boot: "app" });
    snapshot = reduceIntro(snapshot, { type: "skip" });
    expect(snapshot.phase).toBe("done");
    expect(snapshot.skipped).toBe(true);
    expect(introAlreadyPlayed()).toBe(true);
    expect(takeDashboardEntrance()).toBe(false);
  });

  it("ends on the error path without docking or arming dashboard motion", () => {
    let snapshot = createIntroSnapshot(false);
    snapshot = reduceIntro(snapshot, { type: "drawFinished" });
    expect(snapshot.phase).toBe("waiting");
    snapshot = reduceIntro(snapshot, { type: "boot", boot: "error" });
    expect(snapshot.phase).toBe("done");
    expect(snapshot.boot).toBe("error");
    expect(takeDashboardEntrance()).toBe(false);
  });

  it("still finishes for onboarding and sign-in", () => {
    for (const boot of ["onboarding", "signin"] as const) {
      resetIntroLaunchForTests();
      let snapshot = createIntroSnapshot(false);
      snapshot = play(snapshot, [
        { type: "boot", boot },
        { type: "drawFinished" },
        { type: "dockFinished" },
        { type: "revealFinished" },
      ]);
      expect(snapshot.phase).toBe("done");
      expect(snapshot.boot).toBe(boot);
      expect(takeDashboardEntrance()).toBe(false);
    }
  });

  it("arms the dashboard entrance only after a full app intro", () => {
    let snapshot = createIntroSnapshot(false);
    snapshot = play(snapshot, [
      { type: "boot", boot: "app" },
      { type: "drawFinished" },
      { type: "dockFinished" },
    ]);
    expect(snapshot.phase).toBe("revealing");
    expect(takeDashboardEntrance()).toBe(true);
    expect(takeDashboardEntrance()).toBe(false);
  });

  it("uses a short fade path when reduced motion is requested", () => {
    let snapshot = createIntroSnapshot(true);
    expect(snapshot.phase).toBe("waiting");
    snapshot = reduceIntro(snapshot, { type: "boot", boot: "app" });
    expect(snapshot.phase).toBe("revealing");
    snapshot = reduceIntro(snapshot, { type: "revealFinished" });
    expect(snapshot.phase).toBe("done");
    expect(takeDashboardEntrance()).toBe(false);
  });

  it("maps boot state to the first screen the intro should hand off to", () => {
    expect(
      bootOutcome({
        authChecked: false,
        onboardingChecked: false,
        bootError: null,
        user: null,
        hasCompletedOnboarding: false,
        isCompletingSignup: false,
      }),
    ).toBe("pending");
    expect(
      bootOutcome({
        authChecked: true,
        onboardingChecked: true,
        bootError: "Could not restore your session.",
        user: null,
        hasCompletedOnboarding: false,
        isCompletingSignup: false,
      }),
    ).toBe("error");
    expect(
      bootOutcome({
        authChecked: true,
        onboardingChecked: true,
        bootError: null,
        user: { id: "a" },
        hasCompletedOnboarding: false,
        isCompletingSignup: false,
      }),
    ).toBe("onboarding");
    expect(
      bootOutcome({
        authChecked: true,
        onboardingChecked: true,
        bootError: null,
        user: null,
        hasCompletedOnboarding: true,
        isCompletingSignup: false,
      }),
    ).toBe("signin");
    expect(
      bootOutcome({
        authChecked: true,
        onboardingChecked: true,
        bootError: null,
        user: { id: "a" },
        hasCompletedOnboarding: true,
        isCompletingSignup: false,
      }),
    ).toBe("app");
  });
});
