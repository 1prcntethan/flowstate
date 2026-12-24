import { useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import NavBarTop from "../components/NavBarTop";
import Skeleton from "../components/Skeleton";
import SegmentedControl from "../components/SegmentedControl";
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
  selectedSubjects: string[];
  onToggleSubject: (subject: string | null) => void;
  historyWindow?: HistoryWindow;
  onWindow?: (window: HistoryWindow) => void;
  streak?: number;
  now?: Date;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
};

const WINDOWS: { id: HistoryWindow; label: string }[] = [
  { id: "7D", label: "7D" },
  { id: "30D", label: "30D" },
  { id: "All", label: "All" },
];
const METRICS: { id: TrendMetric; label: string }[] = [
  { id: "time", label: "Study Time" },
  { id: "focus", label: "Focus %" },
  { id: "grade", label: "Grade" },
  { id: "coins", label: "Coins" },
];

export function HistoryView({
  sessions,
  selectedSubjects,
  onToggleSubject,
  historyWindow = "30D",
  onWindow,
  streak = 0,
  now = new Date(),
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: ViewProps) {
  const [metric, setMetric] = useState<TrendMetric>("time");
  const windowed = useMemo(
    () => filterSessionsByWindow(sessions, historyWindow, now),
    [sessions, historyWindow, now],
  );
  const subjects = historySubjects(windowed);
  const visible = filterHistory(windowed, selectedSubjects);
  const summary = summarizeAnalytics(visible, sessions, now);
  const trend = useMemo(() => buildDailyTrend(visible, historyWindow, now), [visible, historyWindow, now]);
  const shares = useMemo(() => subjectShares(visible), [visible]);

  return (
    <div className={styles.content}>
      <div className={styles.head}>
        <h1 className={styles.title}>History</h1>
        <SegmentedControl
          options={WINDOWS}
          value={historyWindow}
          onChange={(next) => onWindow?.(next)}
          ariaLabel="History window"
        />
      </div>
      <div className={styles.summary}>
        <div className={styles.stat}>
          <span>Total study hours</span>
          <strong>{(summary.totalMinutes / 60).toFixed(1)} hrs</strong>
        </div>
        <div className={styles.stat}>
          <span>Average grade</span>
          <strong
            className={styles.gradeValue}
            title={summary.averageGrade !== "—" ? `${summary.averageGradeScore}%` : undefined}
          >
            {summary.averageGrade}
            {summary.averageGrade !== "—" && (
              <span className={styles.gradeExact}>{summary.averageGradeScore}%</span>
            )}
          </strong>
        </div>
        <div className={styles.stat}>
          <span>Coins earned</span>
          <strong>+{summary.coinsEarned}</strong>
        </div>
        <div className={styles.stat}>
          <span>Streak</span>
          <strong>{streak || summary.streak}d</strong>
        </div>
      </div>
      <section className={styles.card} aria-label="Daily trends">
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>Daily trends</h2>
          <SegmentedControl
            options={METRICS}
            value={metric}
            onChange={setMetric}
            ariaLabel="Trend metric"
          />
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
            className={selectedSubjects.length === 0 ? styles.pillActive : styles.pill}
            aria-pressed={selectedSubjects.length === 0}
            onClick={() => onToggleSubject(null)}
          >
            All
          </button>
          {subjects.map((name) => (
            <button
              key={name}
              type="button"
              className={selectedSubjects.includes(name) ? styles.pillActive : styles.pill}
              aria-pressed={selectedSubjects.includes(name)}
              onClick={() => onToggleSubject(name)}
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
      {hasMore && (
        <button type="button" className={styles.loadMore} onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Load more sessions"}
        </button>
      )}
    </div>
  );
}

const HISTORY_PAGE = 50;

export default function History({ user, streak }: Props) {
  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [historyWindow, setHistoryWindow] = useState<HistoryWindow>("30D");
  const [loaded, setLoaded] = useState(false);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const readRows = (rows: Record<string, unknown>[]) =>
    rows.map(readHistorySession).filter((row): row is HistorySession => row !== null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await window.electronAPI.getSessionsPage(HISTORY_PAGE);
        if (cancelled) return;
        const rows = Array.isArray(result.sessions) ? result.sessions : [];
        setSessions(readRows(rows));
        setNextToken(result.nextToken);
      } catch {
        if (!cancelled) {
          setSessions([]);
          setNextToken(null);
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const loadMore = async () => {
    if (!nextToken || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await window.electronAPI.getSessionsPage(HISTORY_PAGE, nextToken);
      const rows = Array.isArray(result.sessions) ? result.sessions : [];
      setSessions((current) => [...current, ...readRows(rows)]);
      setNextToken(result.nextToken);
    } finally {
      setLoadingMore(false);
    }
  };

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
        selectedSubjects={selectedSubjects}
        onToggleSubject={(name) => {
          if (name === null) {
            setSelectedSubjects([]);
            return;
          }
          setSelectedSubjects((current) =>
            current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
          );
        }}
        historyWindow={historyWindow}
        onWindow={setHistoryWindow}
        streak={streak}
        hasMore={Boolean(nextToken)}
        loadingMore={loadingMore}
        onLoadMore={() => void loadMore()}
      />
    );
  }, [loaded, sessions, selectedSubjects, historyWindow, streak]);

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      {body}
    </div>
  );
}
