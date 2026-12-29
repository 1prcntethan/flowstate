import { useEffect, useRef, useState } from "react";
import {
  buildWavePath,
  lerpWaveVisual,
  waveMoodCaption,
  waveStrokeColor,
  waveVisualForMood,
  type WaveMood,
  type WaveVisual,
} from "../focusWave";
import styles from "./FocusWave.module.css";

type Variant = "session" | "compact" | "quiet" | "mini";

type Props = {
  mood: WaveMood;
  variant?: Variant;
  paused?: boolean;
  label?: string;
};

const VIEW = {
  session: { width: 520, height: 96, samples: 96, stroke: 4.2 },
  compact: { width: 220, height: 36, samples: 48, stroke: 2.6 },
  quiet: { width: 220, height: 32, samples: 48, stroke: 2.1 },
  mini: { width: 64, height: 16, samples: 28, stroke: 1.6 },
} as const;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

export default function FocusWave({
  mood,
  variant = "session",
  paused = false,
  label,
}: Props) {
  const view = VIEW[variant];
  const hostRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<WaveVisual>(waveVisualForMood(mood));
  const moodRef = useRef(mood);
  const [paths, setPaths] = useState(() => staticPaths(mood, view));
  const [stroke, setStroke] = useState(() => waveStrokeColor(waveVisualForMood(mood).warmth));
  const [glow, setGlow] = useState(() => waveVisualForMood(mood).glow);
  moodRef.current = mood;

  useEffect(() => {
    const host = hostRef.current;
    let frame = 0;
    let last = 0;
    let visible = true;
    let reduced = prefersReducedMotion();
    const started = performance.now();

    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMedia = () => {
      reduced = prefersReducedMotion();
    };
    media?.addEventListener?.("change", onMedia);

    const observer =
      host && "IntersectionObserver" in window
        ? new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
          })
        : null;
    if (host && observer) observer.observe(host);

    const draw = (time: number, visual: WaveVisual) => {
      setPaths({
        primary: buildWavePath({
          width: view.width,
          height: view.height,
          time,
          visual,
          samples: view.samples,
        }),
        secondary: buildWavePath({
          width: view.width,
          height: view.height,
          time,
          visual: {
            ...visual,
            amplitude: visual.amplitude * 0.62,
            coherence: visual.coherence < 0.9 ? 1 : visual.coherence,
          },
          phase: 0.85,
          samples: view.samples,
        }),
      });
      setStroke(waveStrokeColor(visual.warmth));
      setGlow(visual.glow);
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (paused || reduced || document.hidden || !visible) return;
      if (now - last < 33) return;
      last = now;
      const target = waveVisualForMood(moodRef.current);
      visualRef.current = lerpWaveVisual(visualRef.current, target, 0.08);
      draw((now - started) / 1000, visualRef.current);
    };

    if (reduced || paused) {
      visualRef.current = waveVisualForMood(mood);
      draw(0.8, visualRef.current);
    } else {
      frame = requestAnimationFrame(tick);
    }

    const onVisibility = () => {
      if (!document.hidden && !paused && !reduced && frame === 0) {
        frame = requestAnimationFrame(tick);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      media?.removeEventListener?.("change", onMedia);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mood, paused, view.height, view.samples, view.width]);

  const caption = label ?? waveMoodCaption(mood);

  return (
    <div
      ref={hostRef}
      className={`${styles.wrap} ${styles[variant]} ${styles[mood]}`}
      role="img"
      aria-label={`Focus wave: ${caption}`}
    >
      <svg
        className={styles.svg}
        viewBox={`0 0 ${view.width} ${view.height}`}
        width="100%"
        height="100%"
        aria-hidden="true"
      >
        <path
          className={styles.trail}
          d={paths.secondary}
          fill="none"
          stroke={stroke}
          strokeWidth={view.stroke * 0.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={mood === "drifting" ? 0.55 : 0.28 + glow * 0.2}
        />
        <path
          className={styles.line}
          d={paths.primary}
          fill="none"
          stroke={stroke}
          strokeWidth={view.stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            filter:
              variant === "quiet" || variant === "mini"
                ? "none"
                : glow > 0.2
                  ? `drop-shadow(0 0 ${4 + glow * 8}px ${stroke})`
                  : "none",
          }}
        />
      </svg>
    </div>
  );
}

function staticPaths(
  mood: WaveMood,
  view: (typeof VIEW)[Variant],
): { primary: string; secondary: string } {
  const visual = waveVisualForMood(mood);
  return {
    primary: buildWavePath({
      width: view.width,
      height: view.height,
      time: 0.8,
      visual,
      samples: view.samples,
    }),
    secondary: buildWavePath({
      width: view.width,
      height: view.height,
      time: 0.8,
      visual: {
        ...visual,
        amplitude: visual.amplitude * 0.62,
        coherence: visual.coherence < 0.9 ? 1 : visual.coherence,
      },
      phase: 0.85,
      samples: view.samples,
    }),
  };
}
