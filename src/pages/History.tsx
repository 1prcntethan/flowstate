import { useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import NavBarTop from "../components/NavBarTop";
import Skeleton from "../components/Skeleton";
import { useLiveStreak } from "../useLiveStreak";
import {
  filterHistory,
  focusGrade,
  formatSessionWhen,
  formatStudyTime,
  gradeTone,
  historySubjects,
  readHistorySession,
  summarizeHistory,
  type HistorySession,
} from "../history";
import styles from "./History.module.css";

type Props = {
  user: User;
};

type ViewProps = {
  sessions: HistorySession[];
  subject: string | null;
  onSubject: (subject: string | null) => void;
};

export function HistoryView({ sessions, subject, onSubject }: ViewProps) {
  const subjects = historySubjects(sessions);
  const visible = filterHistory(sessions, subject);
  const summary = summarizeHistory(visible);

  return (
    <div className={styles.content}>
      <h1 className={styles.title}>History</h1>
      <div className={styles.summary}>
        <div className={styles.stat}>
          <span>Sessions</span>
          <strong>{summary.sessionCount}</strong>
        </div>
        <div className={styles.stat}>
          <span>Study time</span>
          <strong>{formatStudyTime(summary.totalMinutes)}</strong>
        </div>
        <div className={styles.stat}>
          <span>Average focus</span>
          <strong>{summary.averageFocus}%</strong>
        </div>
      </div>
      {sessions.length > 0 && (
        <div className={styles.filters} role="group" aria-label="Filter by subject">
          <button
            type="button"
            className={subject === null ? styles.pillActive : styles.pill}
            aria-pressed={subject === null}
            onClick={() => onSubject(null)}
          >
            All
          </button>
          {subjects.map((name) => (
            <button
              key={name}
              type="button"
              className={subject === name ? styles.pillActive : styles.pill}
              aria-pressed={subject === name}
              onClick={() => onSubject(name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {sessions.length === 0 ? (
        <div className={styles.empty}>No sessions yet. Finish a session to see it here.</div>
      ) : visible.length === 0 ? (
        <div className={styles.empty}>No sessions for this subject.</div>
      ) : (
        <div className={styles.list}>
          {visible.map((session) => {
            const tone = gradeTone(session.focusScore);
            const gradeClass =
              tone === "green" ? styles.gradeGreen : tone === "amber" ? styles.gradeAmber : styles.gradeRed;
            return (
              <article key={session.sessionId} className={styles.row}>
                <div className={styles.rowMain}>
                  <span className={styles.when}>{formatSessionWhen(session.sessionId)}</span>
                  <span className={styles.subject}>{session.subjects.join(", ")}</span>
                  <span className={styles.duration}>{formatStudyTime(session.durationMinutes)}</span>
                </div>
                <div className={styles.rowScore}>
                  <span className={gradeClass}>{focusGrade(session.focusScore)}</span>
                  <span className={styles.focus}>{session.focusScore}% focus</span>
                </div>
                <span className={styles.coins}>+{session.pointsEarned} coins</span>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function History({ user }: Props) {
  const streak = useLiveStreak(user.id);
  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [subject, setSubject] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await window.electronAPI.getSessions();
        if (cancelled) return;
        const rows = Array.isArray(result.sessions) ? result.sessions : [];
        setSessions(rows.map(readHistorySession).filter((row): row is HistorySession => row !== null));
      } catch {
        if (!cancelled) setSessions([]);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const body = useMemo(() => {
    if (!loaded) {
      return (
        <div className={styles.content}>
          <h1 className={styles.title}>History</h1>
          <div className={styles.summary}>
            <Skeleton height={76} />
            <Skeleton height={76} />
            <Skeleton height={76} />
          </div>
          <Skeleton height={76} />
          <Skeleton height={76} />
          <Skeleton height={76} />
        </div>
      );
    }
    return <HistoryView sessions={sessions} subject={subject} onSubject={setSubject} />;
  }, [loaded, sessions, subject]);

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} />
      {body}
    </div>
  );
}
