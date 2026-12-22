import { useEffect, useState } from "react";
import { streakFromLocalDays } from "./localDay";
import { studyDaysFromSessions } from "./heatmap";

export function useLiveStreak(userId: string, refreshKey = ""): number {
  const [streak, setStreak] = useState(0);

  useEffect(() => {
    if (!userId) {
      setStreak(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const result = await window.electronAPI.getSessions();
        if (cancelled) return;
        const sessions = Array.isArray(result.sessions) ? result.sessions : [];
        setStreak(streakFromLocalDays(studyDaysFromSessions(sessions), new Date()));
      } catch {
        if (!cancelled) setStreak(0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  return streak;
}
