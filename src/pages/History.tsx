import { useEffect, useMemo, useState } from "react";
import type { User } from "../types";
import NavBarTop from "../components/NavBarTop";
import Skeleton from "../components/Skeleton";
import SegmentedControl from "../components/SegmentedControl";
import SubjectDonut from "../components/SubjectDonut";
import TrendChart from "../components/TrendChart";
import WindowPager from "../components/WindowPager";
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
  canPageHistoryWindow,
  filterSessionsByWindow,
  formatDayRange,
  historyFetchSpan,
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
  windowOffset?: number;
  onOffset?: (offset: number) => void;
  streak?: number;
  now?: Date;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  visibleLimit?: number;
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
  windowOffset = 0,
  onOffset,
  streak = 0,
  now = new Date(),
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  visibleLimit,
}: ViewProps) {
  const [metric, setMetric] = useState<TrendMetric>("time");
  const windowed = useMemo(
    () => filterSessionsByWindow(sessions, historyWindow, now, windowOffset),
    [sessions, historyWindow, now, windowOffset],
  );
  const span = historyFetchSpan(historyWindow, now, windowOffset);
  const paging = canPageHistoryWindow(historyWindow, now, windowOffset);
  const subjects = historySubjects(windowed);
  const visible = filterHistory(windowed, selectedSubjects);
  const listed = typeof visibleLimit === "number" ? visible.slice(0, visibleLimit) : visible;
  const summary = summarizeAnalytics(visible, sessions, now);
  const trend = useMemo(
    () => buildDailyTrend(visible, historyWindow, now, windowOffset),
    [visible, historyWindow, now, windowOffset],
  );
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
      {historyWindow !== "All" && (
        <div className={styles.windowRow}>
          <WindowPager
            label={formatDayRange(span.startKey, span.endKey)}
            canPrev={paging.prev}
            canNext={paging.next}
            onPrev={() => onOffset?.(windowOffset + 1)}
            onNext={() => onOffset?.(Math.max(0, windowOffset - 1))}
            ariaLabel="History date window"
          />
        </div>
      )}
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
          <strong>{streak}d</strong>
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
          {listed.map((session) => {
            const scored = session.focusScore !== null;
            const tone = scored ? gradeTone(session.focusScore ?? 0) : "amber";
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
                  <span className={gradeClass}>{scored ? focusGrade(session.focusScore ?? 0) : "—"}</span>
                  <span className={styles.focus}>
                    {scored ? `${session.focusScore}% focus` : session.noData ? "No checks" : "Tracking off"}
                  </span>
                </div>
                <span className={styles.coins}>+{session.pointsEarned} coins</span>
              </article>
            );
          })}
        </div>
      )}
      {(hasMore || (typeof visibleLimit === "number" && visible.length > listed.length)) && (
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
  const [windowOffset, setWindowOffset] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE);

  const readRows = (rows: Record<string, unknown>[]) =>
    rows.map(readHistorySession).filter((row): row is HistorySession => row !== null);

  const loadHistory = async (cancelled: () => boolean) => {
    setLoadError(null);
    setLoaded(false);
    setSessions([]);
    try {
      const span = historyFetchSpan(historyWindow, new Date(), windowOffset);
      const collected: HistorySession[] = [];
      let token: string | null = null;
      do {
        const result = await window.electronAPI.getSessionsPage(HISTORY_PAGE, token, span);
        if (cancelled()) return;
        if (!result.ok) {
          if (collected.length === 0) setSessions([]);
          else setSessions([...collected]);
          setLoadError(result.error ?? "Could not load session history.");
          setLoaded(true);
          return;
        }
        const rows = Array.isArray(result.sessions) ? result.sessions : [];
        collected.push(...readRows(rows));
        token = result.nextToken;
        setSessions([...collected]);
        setLoaded(true);
      } while (token);
      setVisibleCount(HISTORY_PAGE);
    } catch {
      if (!cancelled()) {
        setLoadError("Could not load session history.");
      }
    } finally {
      if (!cancelled()) setLoaded(true);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void loadHistory(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [user.id, historyWindow, windowOffset]);

  const loadMore = () => {
    setVisibleCount((count) => count + HISTORY_PAGE);
  };

  const body = useMemo(() => {
    if (loadError && sessions.length === 0) {
      return (
        <div className={styles.content}>
          <div className={styles.head}>
            <h1 className={styles.title}>History</h1>
          </div>
          <div className={styles.empty}>
            <p>{loadError}</p>
            <button type="button" className={styles.loadMore} onClick={() => void loadHistory(() => false)}>
              Try again
            </button>
          </div>
        </div>
      );
    }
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
      <>
        {loadError && (
          <div className={styles.content}>
            <div className={styles.empty}>
              <p>{loadError}</p>
              <button type="button" className={styles.loadMore} onClick={() => void loadHistory(() => false)}>
                Try again
              </button>
            </div>
          </div>
        )}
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
          onWindow={(next) => {
            setHistoryWindow(next);
            setWindowOffset(0);
            setVisibleCount(HISTORY_PAGE);
          }}
          windowOffset={windowOffset}
          onOffset={(next) => {
            setWindowOffset(next);
            setVisibleCount(HISTORY_PAGE);
          }}
          streak={streak}
          visibleLimit={visibleCount}
          onLoadMore={loadMore}
        />
      </>
    );
  }, [loaded, loadError, sessions, selectedSubjects, historyWindow, windowOffset, streak, visibleCount]);

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      {body}
    </div>
  );
}
