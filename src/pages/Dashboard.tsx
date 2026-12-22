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

type Props = {
  nav: (p: Page) => void;
  user: User;
  streak: number;
};

function asSession(row: Record<string, unknown>): Session | null {
  if (typeof row.sessionId !== "string") return null;
  return {
    sessionId: row.sessionId,
    subject: typeof row.subject === "string" ? row.subject : "",
    durationMinutes: typeof row.durationMinutes === "number" ? row.durationMinutes : 0,
    focusScore: typeof row.focusScore === "number" ? row.focusScore : 0,
    pointsEarned: typeof row.pointsEarned === "number" ? row.pointsEarned : 0,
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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { sessions: result } = await window.electronAPI.getTodaySessions();
        if (cancelled) return;
        const rows = Array.isArray(result) ? result : [];
        const totalMinutes = rows.reduce(
          (sum: number, session) => sum + (typeof session.durationMinutes === "number" ? session.durationMinutes : 0),
          0,
        );
        const weightedFocusSum = rows.reduce((sum: number, session) => {
          const minutes = typeof session.durationMinutes === "number" ? session.durationMinutes : 0;
          const focus = typeof session.focusScore === "number" ? session.focusScore : 0;
          return sum + focus * minutes;
        }, 0);
        const coinsEarned = rows.reduce(
          (sum: number, session) => sum + (typeof session.pointsEarned === "number" ? session.pointsEarned : 0),
          0,
        );
        setStats({
          focusPercentage: totalMinutes > 0 ? Math.round(weightedFocusSum / totalMinutes) : 0,
          hoursStudied: totalMinutes / 60,
          coinsEarned,
        });
      } catch {
        if (!cancelled) {
          setStats({ focusPercentage: 0, hoursStudied: 0, coinsEarned: 0 });
        }
      } finally {
        if (!cancelled) setTodayLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await window.electronAPI.getSessions();
        if (cancelled) return;
        const rows = Array.isArray(result.sessions) ? result.sessions : [];
        setAllSessions(rows);
        setRecentSessions(
          rows
            .slice(0, 5)
            .map(asSession)
            .filter((session): session is Session => session !== null),
        );
      } catch {
        if (!cancelled) {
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
  }, [user.id]);

  const openHistory = () => nav("history");

  return (
    <div className="page">
      <NavBarTop currentCoins={user.coins} streak={streak} userName={user.name} avatarUrl={user.avatarUrl} />
      <div className={styles.dashboardContent}>
        <button className={styles.startSessionButton} onClick={() => nav("presession")}>
          Start session
        </button>
        <div className={styles.dashboardCards}>
          {todayLoaded ? (
            <>
              <DashboardStatCard
                statName="Today's Focus Percentage"
                statValue={`${stats.focusPercentage}%`}
                onViewDetails={openHistory}
              />
              <DashboardStatCard
                statName="Hours Studied Today"
                statValue={`${stats.hoursStudied.toFixed(1)} hrs`}
                onViewDetails={openHistory}
              />
              <DashboardStatCard
                statName="Today's Earnings"
                statValue={`+${stats.coinsEarned} coins`}
                onViewDetails={openHistory}
              />
            </>
          ) : (
            <>
              <Skeleton height={118} width="33%" />
              <Skeleton height={118} width="33%" />
              <Skeleton height={118} width="33%" />
            </>
          )}
        </div>
        {sessionsLoaded ? (
          <MonthHeatmap sessions={allSessions} />
        ) : (
          <Skeleton height={170} />
        )}
        <div className={styles.recentSessions}>
          <span>Recent Sessions</span>
          {!sessionsLoaded ? (
            <>
              <Skeleton height={90} />
              <Skeleton height={90} />
              <Skeleton height={90} />
            </>
          ) : recentSessions.length === 0 ? (
            <div className={styles.emptyState}>
              No sessions yet. Start your first session to see it here!
            </div>
          ) : (
            recentSessions.map((session) => <SessionItem key={session.sessionId} session={session} />)
          )}
        </div>
      </div>
    </div>
  );
}
