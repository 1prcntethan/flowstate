import { useEffect, useMemo, useState } from "react";
import FocusWave from "../components/FocusWave";
import { waveMoodCaption, waveMoodFromFocus, type WaveMood } from "../focusWave";
import type { CheckLabel } from "../scoring";
import styles from "./FocusWaveShowcase.module.css";

type Scene = {
  atMs: number;
  label: CheckLabel | null;
  line: string;
};

const SCENES: Scene[] = [
  { atMs: 0, label: null, line: "No checks yet" },
  { atMs: 1800, label: "on_task", line: "On task · Embedding" },
  { atMs: 6200, label: "off_task", line: "Off task · Head" },
  { atMs: 10800, label: "on_task", line: "On task · Embedding" },
];

const TASKS = ["Read chapter 4 notes", "Finish problem set 3", "Review lecture slides"];

type Props = {
  variant?: "session" | "indicator";
};

function sceneAt(elapsed: number): Scene {
  let current = SCENES[0];
  for (const scene of SCENES) {
    if (elapsed >= scene.atMs) current = scene;
  }
  return current;
}

export default function FocusWaveShowcase({ variant = "session" }: Props) {
  const params = new URLSearchParams(window.location.search);
  const freezeMood = params.get("mood");
  const [elapsed, setElapsed] = useState(0);
  const scene = sceneAt(elapsed);
  const liveMood: WaveMood = waveMoodFromFocus({ latestLabel: scene.label });
  const mood: WaveMood =
    freezeMood === "flowing" || freezeMood === "calm" || freezeMood === "drifting"
      ? freezeMood
      : liveMood;
  const captures = useMemo(() => {
    if (freezeMood === "flowing") return SCENES.filter((item) => item.label === "on_task").slice(0, 1);
    if (freezeMood === "drifting") {
      return SCENES.filter((item) => item.atMs === 1800 || item.atMs === 6200);
    }
    if (freezeMood === "calm") return [];
    return SCENES.filter((item) => item.label && elapsed >= item.atMs);
  }, [elapsed, freezeMood]);

  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Date.now() - started);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  if (variant === "indicator") {
    return (
      <div className={styles.desktop} data-showcase="indicator" data-mood={mood}>
        <div className={styles.lecture}>
          <div className={styles.lectureTop}>YouTube · Organic chemistry lecture</div>
          <div className={styles.lectureStage}>
            <div className={styles.play}>▶</div>
            <div className={styles.lectureTitle}>Alkene addition mechanisms</div>
            <div className={styles.lectureSub}>Synthetic demo · no live capture</div>
          </div>
        </div>
        <div className={styles.indicator}>
          <FocusWave mood={mood} variant="compact" />
          <div className={styles.indicatorMeta}>
            <span>{waveMoodCaption(mood)}</span>
            <span>Hide</span>
          </div>
        </div>
      </div>
    );
  }

  const seconds = Math.max(0, 25 * 60 - Math.floor(elapsed / 1000));
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  return (
    <div className={styles.session} data-showcase="session" data-mood={mood}>
      <div className={styles.titlebar}>
        <img src="/logo512dark.svg" alt="Flowstate" />
      </div>
      <div className={styles.header}>
        <img src="/logo512.svg" className={styles.logo} alt="" />
        <span className={styles.demoTag}>Synthetic demo</span>
      </div>
      <div className={styles.timerBlock}>
        <div className={styles.timer}>
          {mm}:{ss}
        </div>
        <div className={styles.remaining}>remaining</div>
        <FocusWave mood={mood} variant="session" />
        <div
          className={`${styles.badge} ${
            mood === "flowing" ? styles.badgeOn : mood === "drifting" ? styles.badgeOff : styles.badgeCalm
          }`}
        >
          {freezeMood === "flowing"
            ? "On task · Embedding"
            : freezeMood === "drifting"
              ? "Off task · Head"
              : freezeMood === "calm"
                ? "No checks yet"
                : scene.line}
        </div>
        <div className={styles.subtitle}>Studying Organic Chemistry · +12 points</div>
      </div>
      <div className={styles.columns}>
        <div>
          <div className={styles.colTitle}>TASKS</div>
          {TASKS.map((task) => (
            <div key={task} className={styles.task}>
              {task}
            </div>
          ))}
        </div>
        <div>
          <div className={styles.colTitle}>CAPTURES</div>
          {[...captures].reverse().map((item) => (
            <div
              key={item.atMs}
              className={`${styles.capture} ${
                item.label === "off_task" ? styles.captureOff : styles.captureOn
              }`}
            >
              {item.line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
