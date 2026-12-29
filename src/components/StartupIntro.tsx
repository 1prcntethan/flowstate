import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  INTRO_TIMING,
  bootOutcome,
  createIntroSnapshot,
  introHidesTitleLogo,
  reduceIntro,
  type IntroBoot,
  type IntroSnapshot,
} from "../startupIntro";
import styles from "./StartupIntro.module.css";
const LOGO_PATH =
  "M109 267.358C144.584 152.169 180.647 155.148 209.618 267.358C230.961 350.026 270.479 349.281 296.738 267.358C315.676 208.274 354.164 234.092 363.489 267.358C372.815 300.624 392.693 289.204 403 267.358";

type DockShift = {
  x: number;
  y: number;
  scale: number;
};

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useStartupIntro(boot: IntroBoot): IntroSnapshot {
  const [snapshot, setSnapshot] = useState(() => createIntroSnapshot(prefersReducedMotion()));

  useEffect(() => {
    setSnapshot((current) => reduceIntro(current, { type: "boot", boot }));
  }, [boot]);

  useEffect(() => {
    if (snapshot.phase !== "drawing") return;
    const timer = window.setTimeout(() => {
      setSnapshot((current) => reduceIntro(current, { type: "drawFinished" }));
    }, INTRO_TIMING.drawMs);
    return () => window.clearTimeout(timer);
  }, [snapshot.phase]);

  useEffect(() => {
    if (snapshot.phase !== "holding") return;
    const timer = window.setTimeout(() => {
      setSnapshot((current) => reduceIntro(current, { type: "holdFinished" }));
    }, INTRO_TIMING.holdMs);
    return () => window.clearTimeout(timer);
  }, [snapshot.phase]);

  useEffect(() => {
    if (snapshot.phase !== "docking") return;
    const timer = window.setTimeout(() => {
      setSnapshot((current) => reduceIntro(current, { type: "dockFinished" }));
    }, INTRO_TIMING.dockMs);
    return () => window.clearTimeout(timer);
  }, [snapshot.phase]);

  useEffect(() => {
    if (snapshot.phase !== "revealing") return;
    const timer = window.setTimeout(() => {
      setSnapshot((current) => reduceIntro(current, { type: "revealFinished" }));
    }, snapshot.reducedMotion ? 220 : INTRO_TIMING.revealMs);
    return () => window.clearTimeout(timer);
  }, [snapshot.phase, snapshot.reducedMotion]);

  useEffect(() => {
    if (snapshot.phase === "done") return;
    const skip = () => setSnapshot((current) => reduceIntro(current, { type: "skip" }));
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);
    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
  }, [snapshot.phase]);

  return snapshot;
}

export function useIntroBoot(args: {
  authChecked: boolean;
  onboardingChecked: boolean;
  bootError: string | null;
  user: unknown;
  hasCompletedOnboarding: boolean;
  isCompletingSignup: boolean;
}): IntroBoot {
  return bootOutcome(args);
}

type Props = {
  snapshot: IntroSnapshot;
};

export default function StartupIntro({ snapshot }: Props) {
  const markRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<SVGPathElement>(null);
  const [waveLength, setWaveLength] = useState(420);
  const [dock, setDock] = useState<DockShift | null>(null);
  const [drawProgress, setDrawProgress] = useState(false);

  useEffect(() => {
    if (snapshot.phase !== "drawing") {
      setDrawProgress(true);
      return;
    }
    const timer = window.setTimeout(() => setDrawProgress(true), 380);
    return () => window.clearTimeout(timer);
  }, [snapshot.phase]);

  useLayoutEffect(() => {
    const path = waveRef.current;
    if (!path) return;
    setWaveLength(path.getTotalLength());
  }, []);

  useLayoutEffect(() => {
    if (snapshot.phase !== "docking" && snapshot.phase !== "revealing") {
      setDock(null);
      return;
    }
    if (snapshot.phase === "revealing") return;
    const mark = markRef.current;
    const target = document.querySelector("[data-titlebar-logo]");
    if (!mark || !(target instanceof HTMLElement)) return;
    const from = mark.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    if (from.width === 0 || to.width === 0) return;
    setDock({
      x: to.left + to.width / 2 - (from.left + from.width / 2),
      y: to.top + to.height / 2 - (from.top + from.height / 2),
      scale: to.height / from.height,
    });
  }, [snapshot.phase]);

  if (snapshot.phase === "done") return null;

  const waiting = snapshot.phase === "waiting";
  const holding = snapshot.phase === "holding";
  const docking = snapshot.phase === "docking";
  const revealing = snapshot.phase === "revealing";
  const drawn = snapshot.phase !== "drawing" || drawProgress;

  return (
    <div
      className={`${styles.overlay} ${docking ? styles.overlayDock : ""} ${revealing ? styles.overlayOut : ""} ${snapshot.reducedMotion ? styles.reduced : ""}`}
      aria-hidden="true"
    >
      <div className={`${styles.stage} ${revealing ? styles.stageGone : ""}`}>
        <div
          className={`${styles.mark} ${docking || revealing ? styles.markDock : ""}`}
          ref={markRef}
          style={
            dock
              ? {
                  transform: `translate(${dock.x}px, ${dock.y}px) scale(${dock.scale})`,
                }
              : undefined
          }
        >
          <svg className={styles.logo} viewBox="0 0 512 512" fill="none">
            <circle
              className={`${styles.ring} ${drawn ? styles.ringDrawn : ""}`}
              cx="256"
              cy="256"
              r="204"
              stroke="url(#startup-ring)"
              strokeWidth="12"
            />
            <path
              ref={waveRef}
              className={`${styles.wave} ${drawn ? styles.waveDrawn : ""} ${waiting ? styles.waveFlow : ""}`}
              d={LOGO_PATH}
              stroke="url(#startup-wave)"
              strokeWidth="19"
              strokeLinecap="round"
              style={{ strokeDasharray: waveLength, ["--wave-length"]: `${waveLength}` } as React.CSSProperties}
            />
            <circle className={`${styles.dotHalo} ${drawn ? styles.dotIn : ""}`} cx="431.5" cy="153.5" r="28.5" />
            <circle className={`${styles.dot} ${drawn ? styles.dotIn : ""}`} cx="431" cy="153" r="16" />
            <defs>
              <linearGradient id="startup-ring" x1="46" y1="256" x2="466" y2="256" gradientUnits="userSpaceOnUse">
                <stop stopColor="#FFCFA2" />
                <stop offset="1" stopColor="#FF6CCE" />
              </linearGradient>
              <linearGradient id="startup-wave" x1="109" y1="255.58" x2="403" y2="255.58" gradientUnits="userSpaceOnUse">
                <stop stopColor="#F6C08E" />
                <stop offset="1" stopColor="#FF83D2" />
              </linearGradient>
            </defs>
          </svg>
        </div>
        <span className={`${styles.wordmark} ${(drawn || holding) && !docking && !revealing ? styles.wordmarkIn : ""} ${docking || revealing ? styles.wordmarkOut : ""}`}>
          flowstate
        </span>
      </div>
    </div>
  );
}

export { introHidesTitleLogo };
