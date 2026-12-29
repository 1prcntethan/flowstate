import { useEffect, useState } from "react";
import FocusWave from "../components/FocusWave";
import { waveMoodCaption, waveMoodFromFocus, type WaveMood } from "../focusWave";
import type { CheckLabel } from "../scoring";
import styles from "./FocusIndicatorShowcase.module.css";

function labelAt(elapsedMs: number): CheckLabel | null {
  if (elapsedMs < 2000) return null;
  if (elapsedMs < 6000) return "on_task";
  if (elapsedMs < 10000) return "off_task";
  return "on_task";
}

export default function FocusIndicatorShowcase() {
  const [elapsed, setElapsed] = useState(0);
  const mood: WaveMood = waveMoodFromFocus({ latestLabel: labelAt(elapsed) });

  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => setElapsed(Date.now() - started), 100);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className={styles.desktop} data-showcase="indicator" data-mood={mood}>
      <div className={styles.lecture}>
        <div className={styles.lectureTop}>YouTube · Organic chemistry lecture</div>
        <div className={styles.lectureStage}>
          <div className={styles.play}>▶</div>
          <div className={styles.lectureTitle}>Alkene addition mechanisms</div>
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
