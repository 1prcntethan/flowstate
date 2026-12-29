import NavBarTop from "../components/NavBarTop";
import styles from "./Dashboard.module.css";
import type { Page } from "../App";
import type { Session, User } from "../types";
import DashboardStatCard from "../components/DashboardStatCard";
import MonthHeatmap from "../components/MonthHeatmap";
import Skeleton from "../components/Skeleton";
import { useEffect, useState } from "react";
import { SessionItem } from "../components/SessionItem";
import type { HeatmapSession } from "../heatmap";
import { splitSubjectLabels } from "../history";
import { takeDashboardEntrance } from "../startupIntro";

type Props = {
  nav: (p: Page) => void;
  user: User;
  streak: number;
};

function asSession(row: Record<string, unknown>): Session | null {
  if (typeof row.sessionId !== "string") return null;
  return {
    sessionId: row.sessionId,
    subject: splitSubjectLabels(row.subjects).join(", ") || (typeof row.subject === "string" ? splitSubjectLabels(row.subject).join(", ") : ""),
    durationMinutes: typeof row.durationMinutes === "number" ? row.durationMinutes : 0,
    focusScore:
      row.noData === true || row.trackingEnabled === false
        ? null
        : typeof row.focusScore === "number"
          ? row.focusScore
          : null,
    pointsEarned: typeof row.pointsEarned === "number" ? row.pointsEarned : 0,
    trackingEnabled: row.trackingEnabled !== false,
  };
}

export default function Dashboard({ nav, user, streak }: Props) {
  const [todayLoaded, setTodayLoaded] = useState(false);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [stats, setStats] = useState({
    focusPercentage: 0,
    hoursStudied: 0,
    coinsEarned: 0,
  });
  const [recentSessions, setRecentSessions] = useState<Session[]>([]);
  const [allSessions, setAllSessions] = useState<HeatmapSession[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [todayError, setTodayError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [introEnter, setIntroEnter] = useState(() => takeDashboardEntrance());

  useEffect(() => {
    if (!introEnter) return;
    const timer = window.setTimeout(() => setIntroEnter(false), 1400);
    return () => window.clearTimeout(timer);
  }, [introEnter]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const today = await window.electronAPI.getTodaySessions();
        if (cancelled) return;
        if (!today.ok) {
          setLoadError(today.error ?? "Could not load today's sessions.");
          setTodayError(true);
          setTodayLoaded(true);
          return;
        }
        const rows = Array.isArray(today.sessions) ? today.sessions : [];
        const totalMinutes = rows.reduce(
          (sum: number, session) => sum + (typeof session.durationMinutes === "number" ? session.durationMinutes : 0),
          0,
        );
        const scored = rows.filter((session) => session.trackingEnabled !== false && typeof session.focusScore === "number");
        const scoredMinutes = scored.reduce(
          (sum: number, session) => sum + (typeof session.durationMinutes === "number" ? session.durationMinutes : 0),
          0,
        );
        const weightedFocusSum = scored.reduce((sum: number, session) => {
          const minutes = typeof session.durationMinutes === "number" ? session.durationMinutes : 0;
          const focus = typeof session.focusScore === "number" ? session.focusScore : 0;
          return sum + focus * minutes;
        }, 0);
        const coinsEarned = rows.reduce(
          (sum: number, session) => sum + (typeof session.pointsEarned === "number" ? session.pointsEarned : 0),
          0,
        );
        setStats({
          focusPercentage: scoredMinutes > 0 ? Math.round(weightedFocusSum / scoredMinutes) : 0,
          hoursStudied: totalMinutes / 60,
          coinsEarned,
        });
        setTodayError(false);
        setLoadError(null);
      } catch {
        if (!cancelled) {
          setLoadError("Could not load today's sessions.");
          setTodayError(true);
        }
      } finally {
        if (!cancelled) setTodayLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id, reloadKey]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [heatmap, recent] = await Promise.all([
          window.electronAPI.getHeatmapSessions(),
          window.electronAPI.getRecentSessions(5),
        ]);
        if (cancelled) return;
        if (!heatmap.ok || !recent.ok) {
          setLoadError(heatmap.error ?? recent.error ?? "Could not load sessions.");
          setAllSessions([]);
          setRecentSessions([]);
          return;
        }
        setAllSessions(Array.isArray(heatmap.sessions) ? heatmap.sessions : []);
        const rows = Array.isArray(recent.sessions) ? recent.sessions : [];
        setRecentSessions(rows.map(asSession).filter((session): session is Session => session !== null));
      } catch {
        if (!cancelled) {
          setLoadError("Could not load sessions.");
          setAllSessions([]);
          setRecentSessions([]);
        }
      } finally {
        if (!cancelled) setSessionsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id, reloadKey]);

  const openHistory = () => nav("history");

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      <div className={styles.dashboardContent}>
        <button
          className={`${styles.startSessionButton} ${introEnter ? styles.introEnter : ""}`}
          onClick={() => nav("presession")}
        >
          Start session
        </button>
        {loadError && (
          <div className={styles.emptyState}>
            <p>{loadError}</p>
            <button
              type="button"
              className={styles.recentLink}
              onClick={() => {
                setTodayLoaded(false);
                setSessionsLoaded(false);
                setTodayError(false);
                setReloadKey((key) => key + 1);
              }}
            >
              Try again
            </button>
          </div>
        )}
        <div className={styles.dashboardCards}>
          {todayLoaded && !todayError ? (
            <>
              <DashboardStatCard
                className={introEnter ? `${styles.introEnter} ${styles.introEnterCard1}` : undefined}
                statName="Today's Focus Percentage"
                statValue={`${stats.focusPercentage}%`}
                onViewDetails={openHistory}
              />
              <DashboardStatCard
                className={introEnter ? `${styles.introEnter} ${styles.introEnterCard2}` : undefined}
                statName="Hours Studied Today"
                statValue={`${stats.hoursStudied.toFixed(1)} hrs`}
                onViewDetails={openHistory}
              />
              <DashboardStatCard
                className={introEnter ? `${styles.introEnter} ${styles.introEnterCard3}` : undefined}
                statName="Today's Earnings"
                statValue={`+${stats.coinsEarned} coins`}
                onViewDetails={openHistory}
              />
            </>
          ) : todayError ? null : (
            <>
              <Skeleton height={118} />
              <Skeleton height={118} />
              <Skeleton height={118} />
            </>
          )}
        </div>
        {sessionsLoaded ? (
          <MonthHeatmap sessions={allSessions} fillSweep={introEnter} />
        ) : (
          <Skeleton height={170} />
        )}
        <div className={styles.recentSessions}>
          <div className={styles.recentHead}>
            <h2 className={styles.recentTitle}>Recent sessions</h2>
            {recentSessions.length > 0 && (
              <button type="button" className={styles.recentLink} onClick={openHistory}>
                View history
              </button>
            )}
          </div>
          {!sessionsLoaded ? (
            <>
              <Skeleton height={68} />
              <Skeleton height={68} />
              <Skeleton height={68} />
            </>
          ) : recentSessions.length === 0 ? (
            <div className={styles.emptyState}>
              No sessions yet. Start your first session to see it here.
            </div>
          ) : (
            <div className={styles.recentList}>
              {recentSessions.map((session) => (
                <SessionItem key={session.sessionId} session={session} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
