import { useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import NavBarTop from "../components/NavBarTop";
import Skeleton from "../components/Skeleton";
import SubjectDonut from "../components/SubjectDonut";
import TrendChart from "../components/TrendChart";
import {
  filterHistory,
  focusGrade,
  formatSessionWhen,
  formatStudyTime,
  gradeTone,
  historySubjects,
  readHistorySession,
  type HistorySession,
} from "../history";
import {
  buildDailyTrend,
  filterSessionsByWindow,
  sessionSubjectTags,
  subjectShares,
  summarizeAnalytics,
  type HistoryWindow,
  type TrendMetric,
} from "../historyAnalytics";
import styles from "./History.module.css";

type Props = {
  user: User;
  streak: number;
};

type ViewProps = {
  sessions: HistorySession[];
  subject: string | null;
  onSubject: (subject: string | null) => void;
  historyWindow?: HistoryWindow;
  onWindow?: (window: HistoryWindow) => void;
  streak?: number;
  now?: Date;
};

const WINDOWS: HistoryWindow[] = ["7D", "30D", "All"];
const METRICS: { id: TrendMetric; label: string }[] = [
  { id: "time", label: "Study Time" },
  { id: "focus", label: "Focus %" },
  { id: "grade", label: "Grade" },
];

export function HistoryView({
  sessions,
  subject,
  onSubject,
  historyWindow = "30D",
  onWindow,
  streak = 0,
  now = new Date(),
}: ViewProps) {
  const [metric, setMetric] = useState<TrendMetric>("time");
  const windowed = useMemo(
    () => filterSessionsByWindow(sessions, historyWindow, now),
    [sessions, historyWindow, now],
  );
  const subjects = historySubjects(windowed);
  const visible = filterHistory(windowed, subject);
  const summary = summarizeAnalytics(visible, sessions, now);
  const trend = useMemo(() => buildDailyTrend(visible, historyWindow, now), [visible, historyWindow, now]);
  const shares = useMemo(() => subjectShares(visible), [visible]);

  return (
    <div className={styles.content}>
      <div className={styles.head}>
        <h1 className={styles.title}>History</h1>
        <div className={styles.segmented} role="tablist" aria-label="History window">
          {WINDOWS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={historyWindow === item}
              className={historyWindow === item ? styles.segmentActive : styles.segment}
              onClick={() => onWindow?.(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.summary}>
        <div className={styles.stat}>
          <span>Total study hours</span>
          <strong>{(summary.totalMinutes / 60).toFixed(1)} hrs</strong>
        </div>
        <div className={styles.stat}>
          <span>Average grade</span>
          <strong>
            {summary.averageGrade}
            {summary.sessionCount > 0 ? ` · ${summary.averageGradeScore}` : ""}
          </strong>
        </div>
        <div className={styles.stat}>
          <span>Average focus</span>
          <strong>{summary.averageFocus}%</strong>
        </div>
        <div className={styles.stat}>
          <span>Streak</span>
          <strong>{streak || summary.streak}d</strong>
        </div>
      </div>
      <section className={styles.card} aria-label="Daily trends">
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>Daily trends</h2>
          <div className={styles.segmented} role="tablist" aria-label="Trend metric">
            {METRICS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={metric === item.id}
                className={metric === item.id ? styles.segmentActive : styles.segment}
                onClick={() => setMetric(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <TrendChart points={trend} metric={metric} />
      </section>
      <section className={styles.card} aria-label="Study time by subject">
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>Subjects</h2>
        </div>
        <SubjectDonut shares={shares} totalMinutes={summary.totalMinutes} />
      </section>
      {windowed.length > 0 && (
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
        <div className={styles.empty}>No sessions in this window.</div>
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
                  <div className={styles.subjectPills}>
                    {sessionSubjectTags(session).map((tag) => (
                      <span key={tag} className={styles.subjectPill}>
                        {tag}
                      </span>
                    ))}
                  </div>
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

export default function History({ user, streak }: Props) {
  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [subject, setSubject] = useState<string | null>(null);
  const [historyWindow, setHistoryWindow] = useState<HistoryWindow>("30D");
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
          <div className={styles.head}>
            <h1 className={styles.title}>History</h1>
            <Skeleton height={36} width={168} radius={999} />
          </div>
          <div className={styles.summary}>
            <Skeleton height={96} />
            <Skeleton height={96} />
            <Skeleton height={96} />
            <Skeleton height={96} />
          </div>
          <Skeleton height={312} />
          <Skeleton height={312} />
          <Skeleton height={76} />
          <Skeleton height={76} />
          <Skeleton height={76} />
        </div>
      );
    }
    return (
      <HistoryView
        sessions={sessions}
        subject={subject}
        onSubject={setSubject}
        historyWindow={historyWindow}
        onWindow={setHistoryWindow}
        streak={streak}
      />
    );
  }, [loaded, sessions, subject, historyWindow, streak]);

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      {body}
    </div>
  );
}
