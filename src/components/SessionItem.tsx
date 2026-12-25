import styles from "./SessionItem.module.css";
import type { Session } from "../types";
import { focusGrade, gradeTone } from "../history";

function sessionTimestamp(sessionId: string): Date {
  return new Date(sessionId.replace("SESSION#", ""));
}

function formatRelativeTime(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.max(0, Math.round(diffMs / 60000));
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.round(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  return `${diffDays}d ago`;
}

function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

export function SessionItem({ session }: { session: Session }) {
  const time = sessionTimestamp(session.sessionId);
  const scored = session.focusScore !== null;
  const tone = scored ? gradeTone(session.focusScore ?? 0) : "amber";
  const gradeClass =
    tone === "green" ? styles.gradeGreen : tone === "amber" ? styles.gradeAmber : styles.gradeRed;
  const subject = session.subject.trim() || "Untitled session";
  const unscoredLabel = session.noData || session.trackingEnabled !== false ? "No checks" : "Tracking off";

  return (
    <article className={styles.sessionItem}>
      <span className={`${styles.grade} ${gradeClass}`} title={scored ? `${session.focusScore}% focus` : unscoredLabel}>
        {scored ? focusGrade(session.focusScore ?? 0) : "—"}
      </span>
      <div className={styles.main}>
        <span className={styles.subject}>{subject}</span>
        <span className={styles.meta}>
          {formatDuration(session.durationMinutes)} · {scored ? `${session.focusScore}% focus` : unscoredLabel}
        </span>
      </div>
      <div className={styles.side}>
        <span className={styles.coins}>+{session.pointsEarned}</span>
        <span className={styles.time}>{formatRelativeTime(time)}</span>
      </div>
    </article>
  );
}
