import styles from "./MiniSession.module.css";
import FocusWave from "./FocusWave";
import type { WaveMood } from "../focusWave";

type LatestLabel = "on_task" | "off_task" | "ambiguous" | null;

type Props = {
  timeLeft: number;
  pointsEarned: number;
  latestLabel: LatestLabel;
  waveMood: WaveMood;
  trackingPaused: boolean;
  onExpand: () => void;
  onBreak: () => void;
  breakDisabled: boolean;
  onEnd: () => void;
};

function latestDotClass(label: LatestLabel, styles: Record<string, string>): string {
  if (label === "on_task") return styles.dotOn;
  if (label === "off_task") return styles.dotOff;
  if (label === "ambiguous") return styles.dotAmbiguous;
  return "";
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function MiniSession({
  timeLeft,
  pointsEarned,
  latestLabel,
  waveMood,
  trackingPaused,
  onExpand,
  onBreak,
  breakDisabled,
  onEnd,
}: Props) {
  return (
    <div className={styles.container}>
      <div className={styles.left}>
        <div className={styles.topleft}>
          <span className={styles.timer}>{formatTime(timeLeft)}</span>
          <span className={styles.points}>+{pointsEarned} points</span>
        </div>
        <div className={styles.statusRow}>
          <span
            className={`${styles.dot} ${latestDotClass(latestLabel, styles)}`}
            title={
              trackingPaused
                ? "Tracking paused"
                : latestLabel === "on_task"
                  ? "Latest check: on task"
                  : latestLabel === "off_task"
                    ? "Latest check: off task"
                    : latestLabel === "ambiguous"
                      ? "Latest check: ambiguous"
                      : "No checks yet"
            }
          />
        </div>
        <div className={styles.miniWave}>
          <FocusWave mood={waveMood} variant="mini" />
        </div>
      </div>

      <div className={styles.right}>
        <button className={styles.iconBtn} onClick={onExpand} title="Expand">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </button>

        <button
          className={`${styles.iconBtn} ${breakDisabled ? styles.iconBtnDisabled : ""}`}
          onClick={onBreak}
          disabled={breakDisabled}
          title="Take a break"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="4" width="4" height="16" rx="1" />
            <rect x="14" y="4" width="4" height="16" rx="1" />
          </svg>
        </button>

        <button
          className={`${styles.iconBtn} ${styles.iconBtnEnd}`}
          onClick={onEnd}
          title="End session"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
