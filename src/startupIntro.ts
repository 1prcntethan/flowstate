export type IntroBoot = "pending" | "app" | "error" | "onboarding" | "signin";

export type IntroPhase = "drawing" | "holding" | "waiting" | "docking" | "revealing" | "done";

export type IntroSnapshot = {
  phase: IntroPhase;
  played: boolean;
  skipped: boolean;
  reducedMotion: boolean;
  boot: IntroBoot;
};

export type IntroEvent =
  | { type: "drawFinished" }
  | { type: "holdFinished" }
  | { type: "boot"; boot: IntroBoot }
  | { type: "skip" }
  | { type: "dockFinished" }
  | { type: "revealFinished" };

export const INTRO_TIMING = {
  drawMs: 720,
  holdMs: 640,
  dockMs: 700,
  revealMs: 140,
} as const;

export function introDurationMs(): number {
  return INTRO_TIMING.drawMs + INTRO_TIMING.holdMs + INTRO_TIMING.dockMs + INTRO_TIMING.revealMs;
}

let launchPlayed = false;
let dashboardEntranceArmed = false;

export function resetIntroLaunchForTests(): void {
  launchPlayed = false;
  dashboardEntranceArmed = false;
}

export function introAlreadyPlayed(): boolean {
  return launchPlayed;
}

export function markIntroPlayed(): void {
  launchPlayed = true;
}

export function armDashboardEntrance(): void {
  if (launchPlayed) return;
  dashboardEntranceArmed = true;
}

export function takeDashboardEntrance(): boolean {
  if (!dashboardEntranceArmed) return false;
  dashboardEntranceArmed = false;
  return true;
}

export function bootOutcome(args: {
  authChecked: boolean;
  onboardingChecked: boolean;
  bootError: string | null;
  user: unknown;
  hasCompletedOnboarding: boolean;
  isCompletingSignup: boolean;
}): IntroBoot {
  if (!args.authChecked || !args.onboardingChecked) return "pending";
  if (args.bootError) return "error";
  if (!args.hasCompletedOnboarding || args.isCompletingSignup) return "onboarding";
  if (!args.user) return "signin";
  return "app";
}

export function createIntroSnapshot(reducedMotion: boolean): IntroSnapshot {
  if (launchPlayed) {
    return {
      phase: "done",
      played: true,
      skipped: false,
      reducedMotion,
      boot: "pending",
    };
  }
  return {
    phase: reducedMotion ? "waiting" : "drawing",
    played: false,
    skipped: false,
    reducedMotion,
    boot: "pending",
  };
}

function finish(snapshot: IntroSnapshot, skipped: boolean): IntroSnapshot {
  markIntroPlayed();
  if (skipped || snapshot.boot !== "app") dashboardEntranceArmed = false;
  return {
    ...snapshot,
    phase: "done",
    played: true,
    skipped,
  };
}

function beginDock(snapshot: IntroSnapshot): IntroSnapshot {
  if (snapshot.boot === "app" && !snapshot.reducedMotion) {
    dashboardEntranceArmed = true;
  }
  return { ...snapshot, phase: "docking" };
}

function afterDraw(snapshot: IntroSnapshot): IntroSnapshot {
  if (snapshot.boot === "pending") {
    return { ...snapshot, phase: "waiting" };
  }
  if (snapshot.boot === "error") {
    return finish(snapshot, false);
  }
  if (snapshot.reducedMotion) {
    return { ...snapshot, phase: "revealing" };
  }
  return { ...snapshot, phase: "holding" };
}

export function reduceIntro(snapshot: IntroSnapshot, event: IntroEvent): IntroSnapshot {
  if (snapshot.phase === "done" || snapshot.played) {
    return snapshot.phase === "done" ? snapshot : { ...snapshot, phase: "done" };
  }

  if (event.type === "skip") {
    return finish(snapshot, true);
  }

  if (event.type === "boot") {
    const next = { ...snapshot, boot: event.boot };
    if (event.boot === "error") return finish(next, false);
    if (snapshot.phase === "waiting" && event.boot !== "pending") return afterDraw(next);
    return next;
  }

  if (event.type === "drawFinished" && snapshot.phase === "drawing") {
    return afterDraw(snapshot);
  }

  if (event.type === "holdFinished" && snapshot.phase === "holding") {
    if (snapshot.boot === "pending") return { ...snapshot, phase: "waiting" };
    if (snapshot.boot === "error") return finish(snapshot, false);
    return beginDock(snapshot);
  }

  if (event.type === "dockFinished" && snapshot.phase === "docking") {
    return { ...snapshot, phase: "revealing" };
  }

  if (event.type === "revealFinished" && snapshot.phase === "revealing") {
    return finish(snapshot, false);
  }

  return snapshot;
}

export function introHidesTitleLogo(snapshot: IntroSnapshot): boolean {
  return (
    snapshot.phase === "drawing" ||
    snapshot.phase === "holding" ||
    snapshot.phase === "waiting" ||
    snapshot.phase === "docking"
  );
}

export function introCoversApp(snapshot: IntroSnapshot): boolean {
  return snapshot.phase !== "done";
}
