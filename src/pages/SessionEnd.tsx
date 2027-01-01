import { useState } from "react";
import type { Page } from "../App";
import type { TodoItem } from "../types";
import { isTodoDone } from "../todos";
import styles from "./SessionEnd.module.css";

type Props = {
  nav: (p: Page) => void;
  subject: string;
  durationMinutes: number;
  noData: boolean;
  focusScore: number | null; // curved score, or null when no checks were recorded
  pointsEarned: number;
  breakPenalty: number; // always 0; overtime is scored as ambiguous checks
  onTaskCount: number;
  totalCaptures: number;
  breakMinutes: number;
  todos: TodoItem[];
  trackingEnabled?: boolean;
  endedBecauseSleep?: boolean;
  streak: number;
  saveError?: string | null;
  saving?: boolean;
  saved?: boolean;
  onRetrySave?: () => void;
  onCarryChange?: (carryIncomplete: boolean) => void;
};

export default function SessionEnd({
  nav,
  subject,
  durationMinutes,
  noData,
  focusScore,
  pointsEarned,
  breakPenalty,
  onTaskCount,
  totalCaptures,
  breakMinutes,
  todos,
  trackingEnabled = true,
  endedBecauseSleep = false,
  streak,
  saveError = null,
  saving = false,
  saved = true,
  onRetrySave,
  onCarryChange,
}: Props) {
  const [carryIncomplete, setCarryIncomplete] = useState(false);

  const completedCount = todos.filter((t) => isTodoDone(t)).length;
  const incompleteCount = todos.length - completedCount;
  const focusPoints = pointsEarned + breakPenalty;
  const untracked = !trackingEnabled;
  const canLeave = !saving && (saved || Boolean(saveError));

  const headline = noData || (focusScore === null && !untracked)
    ? "No data"
    : untracked
      ? "Session saved"
      : (focusScore ?? 0) >= 90
        ? "Amazing session!"
        : (focusScore ?? 0) >= 75
          ? "Great session!"
          : (focusScore ?? 0) >= 60
            ? "Good effort!"
            : "Keep going!";

  function returnGrade(score: number) {
    if (score >= 97) {
      return <span className={styles.sessionGreen}>A+</span>;
    } else if (score >= 93) {
      return <span className={styles.sessionGreen}>A</span>;
    } else if (score >= 90) {
      return <span className={styles.sessionGreen}>A-</span>;
    } else if (score >= 87) {
      return <span className={styles.sessionAmber}>B+</span>;
    } else if (score >= 83) {
      return <span className={styles.sessionAmber}>B</span>;
    } else if (score >= 80) {
      return <span className={styles.sessionAmber}>B-</span>;
    } else if (score >= 77) {
      return <span className={styles.sessionAmber}>C+</span>;
    } else if (score >= 73) {
      return <span className={styles.sessionAmber}>C</span>;
    } else if (score >= 70) {
      return <span className={styles.sessionAmber}>C-</span>;
    } else if (score >= 67) {
      return <span className={styles.sessionRed}>D+</span>;
    } else if (score >= 63) {
      return <span className={styles.sessionRed}>D</span>;
    } else if (score >= 60) {
      return <span className={styles.sessionRed}>D-</span>;
    } else {
      return <span className={styles.sessionRed}>F</span>;
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.scrollArea}>
        {/* ── Card graphic ── */}
        <div className={styles.cardWrap}>
          {noData || untracked || focusScore === null ? (
            <span className={styles.sessionAmber}>—</span>
          ) : (
            returnGrade(focusScore)
          )}
        </div>

        {/* ── Headline ── */}
        <h1 className={styles.headline}>{headline}</h1>
        {endedBecauseSleep ? (
          <p className={styles.subline}>Your session ended because your computer was asleep.</p>
        ) : null}
        <p className={styles.subline}>
          {noData
            ? "No focus checks were recorded, so this session does not change your score, coins, or streak."
            : untracked
              ? `${subject}—${durationMinutes} minutes. Tracking was off, so coins are sharply reduced.`
              : `${subject}—${durationMinutes} minutes`}
        </p>

        {/* ── Points ── */}
        <div className={styles.pointsBlock}>
          <span className={styles.pointsNumber}>+{pointsEarned}</span>
          <span className={styles.pointsLabel}>points earned</span>
          <div className={styles.pointsBreakdown}>
            <span className={styles.pointsPos}>+ {focusPoints} focus</span>
            <span className={styles.pointsNeg}>-{breakPenalty} breaks</span>
            {/* <span className={styles.pointsNeg}>-{incompletePenalty} incomplete</span> */}
          </div>
        </div>

        {/* ── Stat cards ── */}
        <div className={styles.statsRow}>
          <div className={styles.statCard}>
            <span className={styles.statValue}>{durationMinutes}m</span>
            <span className={styles.statLabel}>Duration</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>
              {noData || untracked || focusScore === null ? "—" : `${focusScore}%`}
            </span>
            <span className={styles.statLabel}>Focus</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>
              {onTaskCount}/{totalCaptures}
            </span>
            <span className={styles.statLabel}>On-task</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>{breakMinutes}m</span>
            <span className={styles.statLabel}>Break</span>
          </div>
        </div>

        {/* ── Task completion ── */}
        <div className={styles.taskSection}>
          <span className={styles.taskSectionTitle}>TASK COMPLETION</span>
          {todos.map((t) => (
            <div key={t.id} className={styles.taskRow}>
              <span
                className={`${styles.taskDot} ${isTodoDone(t) ? styles.taskDotDone : styles.taskDotMiss}`}
              />
              <span
                className={`${styles.taskText} ${isTodoDone(t) ? styles.taskTextDone : ""}`}
              >
                {t.text}
              </span>
            </div>
          ))}
        </div>

        {/* ── Streak ── */}
        {streak > 0 && (
          <div className={styles.streakPill}>🔥 {streak} Day streak!</div>
        )}

        {/* ── Carry toggle ── */}
        {incompleteCount > 0 && (
          <div className={styles.carryRow}>
            <span className={styles.carryLabel}>
              Carry {incompleteCount} incomplete task
              {incompleteCount !== 1 ? "s" : ""} to next session?
            </span>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={carryIncomplete}
                onChange={(e) => {
                  setCarryIncomplete(e.target.checked);
                  onCarryChange?.(e.target.checked);
                }}
              />
              <span className={styles.slider} />
            </label>
          </div>
        )}

        {saveError && (
          <div className={styles.saveError}>
            <p>{saveError}</p>
            <button type="button" className={styles.retryBtn} onClick={onRetrySave} disabled={saving}>
              {saving ? "Saving…" : "Try saving again"}
            </button>
          </div>
        )}

        {/* ── Actions ── */}
        <button className={styles.dashBtn} onClick={() => nav("dashboard")} disabled={!canLeave}>
          {saving ? "Saving…" : "Back to dashboard"}
        </button>

        <div style={{ height: 32 }} />
      </div>
    </div>
  );
}
