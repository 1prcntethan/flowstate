import { useEffect, useLayoutEffect, useState } from "react";
import {
  SESSION_START_TIMING,
  readSessionStartSources,
  rectFromElement,
  type StartRect,
} from "../sessionStart";
import styles from "./SessionStartTransition.module.css";

type Props = {
  reduced: boolean;
  onDone: () => void;
};

type Targets = {
  timer: StartRect | null;
  wave: StartRect | null;
  subjects: StartRect | null;
  tasks: StartRect[];
};

function formatDuration(minutes: number): string {
  const total = Math.max(0, minutes) * 60;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function boxStyle(rect: StartRect): React.CSSProperties {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

export default function SessionStartTransition({ reduced, onDone }: Props) {
  const sources = readSessionStartSources();
  const [rippleOpen, setRippleOpen] = useState(false);
  const [settling, setSettling] = useState(false);
  const [lifted, setLifted] = useState(false);
  const [flying, setFlying] = useState(false);
  const [durationAtTimer, setDurationAtTimer] = useState(false);
  const [clocked, setClocked] = useState(false);
  const [handoff, setHandoff] = useState(false);
  const [targets, setTargets] = useState<Targets | null>(null);

  const measureTargets = () => {
    setTargets({
      timer: rectFromElement(document.querySelector("[data-session-timer]")),
      wave: rectFromElement(document.querySelector("[data-session-wave]")),
      subjects: rectFromElement(document.querySelector("[data-session-subjects]")),
      tasks: [...document.querySelectorAll("[data-session-task-target]")].flatMap((element) => {
        const rect = rectFromElement(element);
        return rect ? [rect] : [];
      }),
    });
  };

  useLayoutEffect(() => {
    if (reduced) return;
    measureTargets();
  }, [reduced]);

  useEffect(() => {
    if (!flying) return;
    measureTargets();
    const frame = window.requestAnimationFrame(() => setDurationAtTimer(true));
    return () => window.cancelAnimationFrame(frame);
  }, [flying]);

  useEffect(() => {
    if (!settling) return;
    measureTargets();
  }, [settling]);

  useEffect(() => {
    const total = reduced ? SESSION_START_TIMING.reducedMs : SESSION_START_TIMING.totalMs;
    const open = window.setTimeout(() => setRippleOpen(true), 40);
    const lift = window.setTimeout(() => setLifted(true), reduced ? 0 : 250);
    const fly = window.setTimeout(() => setFlying(true), reduced ? 0 : 310);
    const clock = window.setTimeout(() => setClocked(true), reduced ? 0 : 500);
    const settle = window.setTimeout(() => setSettling(true), reduced ? 0 : 540);
    const reveal = window.setTimeout(() => setHandoff(true), reduced ? SESSION_START_TIMING.reducedRevealMs : SESSION_START_TIMING.revealMs);
    const done = window.setTimeout(() => onDone(), total);
    return () => {
      window.clearTimeout(open);
      window.clearTimeout(lift);
      window.clearTimeout(fly);
      window.clearTimeout(clock);
      window.clearTimeout(settle);
      window.clearTimeout(reveal);
      window.clearTimeout(done);
    };
  }, [onDone, reduced]);

  if (reduced) {
    return <div className={styles.reducedVeil} aria-hidden="true" />;
  }

  if (!sources) return null;

  const buttonCx = sources.button.left + sources.button.width / 2;
  const buttonCy = sources.button.top + sources.button.height / 2;
  const rippleSize = Math.hypot(window.innerWidth, window.innerHeight) * 1.15;
  const wave = targets?.wave;
  const settleSize = wave ? Math.max(wave.width, 72) : 220;
  const rippleRect = settling && wave
    ? {
        left: wave.left + wave.width / 2,
        top: wave.top + wave.height / 2,
        width: settleSize,
        height: settleSize,
      }
    : { left: buttonCx, top: buttonCy, width: rippleSize, height: rippleSize };
  const durationFrom = sources.duration ?? sources.button;
  const durationTo = durationAtTimer && targets?.timer ? targets.timer : durationFrom;
  const durationText = clocked ? formatDuration(sources.durationMinutes) : sources.durationLabel;

  return (
    <div className={styles.overlay} aria-hidden="true">
      <div
        className={`${styles.ripple} ${rippleOpen ? styles.rippleOpen : ""} ${settling ? styles.rippleSettle : ""}`}
        style={{
          left: rippleRect.left,
          top: rippleRect.top,
          width: rippleRect.width,
          height: rippleRect.height,
        }}
      />
      {sources.duration && lifted ? (
        <div
          className={`${styles.durationFly} ${clocked ? styles.durationClock : ""} ${handoff ? styles.fadeOut : ""}`}
          style={{
            ...boxStyle(durationTo),
            fontSize: durationAtTimer && targets?.timer ? 64 : 16,
          }}
        >
          {durationText}
        </div>
      ) : null}
    </div>
  );
}
