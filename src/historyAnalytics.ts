import { localDayKey, streakFromLocalDays } from "./localDay";
import { focusGrade, sessionDate, type HistorySession } from "./history";

export type HistoryWindow = "7D" | "30D" | "All";
export type TrendMetric = "time" | "focus" | "grade" | "coins";

export type AnalyticsSummary = {
  totalMinutes: number;
  averageFocus: number;
  averageGrade: string;
  averageGradeScore: number;
  streak: number;
  sessionCount: number;
  coinsEarned: number;
};

export type TrendPoint = {
  key: string;
  minutes: number;
  focus: number | null;
  grade: string | null;
  sessionCount: number;
  coins: number;
};

export type SubjectShare = {
  subject: string;
  minutes: number;
  share: number;
};

export const UNTAGGED_SUBJECT = "Untagged";

export function historySessionDay(session: HistorySession): string | null {
  if (session.todayKey && /^\d{4}-\d{2}-\d{2}$/.test(session.todayKey)) return session.todayKey;
  const date = sessionDate(session.sessionId);
  return date ? localDayKey(date) : null;
}

export function sessionSubjectTags(session: HistorySession): string[] {
  const tags = session.subjects.map((subject) => subject.trim()).filter(Boolean);
  return tags.length > 0 ? tags : [UNTAGGED_SUBJECT];
}

function parseDay(key: string): Date {
  const [year, month, day] = key.split("-").map((part) => Number(part));
  return new Date(year, month - 1, day);
}

export function shiftDayKey(key: string, deltaDays: number): string {
  const date = parseDay(key);
  date.setDate(date.getDate() + deltaDays);
  return localDayKey(date);
}

export function eachDayKey(start: string, end: string): string[] {
  const keys: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    keys.push(cursor);
    cursor = shiftDayKey(cursor, 1);
    if (keys.length > 4000) break;
  }
  return keys;
}

export function windowStartKey(window: HistoryWindow, now: Date): string | null {
  if (window === "All") return null;
  const today = localDayKey(now);
  return shiftDayKey(today, window === "7D" ? -6 : -29);
}

export function filterSessionsByWindow(
  sessions: readonly HistorySession[],
  window: HistoryWindow,
  now: Date,
): HistorySession[] {
  const today = localDayKey(now);
  const start = windowStartKey(window, now);
  return sessions.filter((session) => {
    const day = historySessionDay(session);
    if (!day || day > today) return false;
    return start === null || day >= start;
  });
}

function scoredSessions(sessions: readonly HistorySession[]): HistorySession[] {
  return sessions.filter((session) => session.durationMinutes > 0);
}

export function weightedAverageFocus(sessions: readonly HistorySession[]): number {
  const scored = scoredSessions(sessions);
  const totalMinutes = scored.reduce((sum, session) => sum + session.durationMinutes, 0);
  if (scored.length === 0 || totalMinutes <= 0) return 0;
  const weighted = scored.reduce((sum, session) => sum + session.focusScore * session.durationMinutes, 0);
  return Math.round(weighted / totalMinutes);
}

export function summarizeAnalytics(
  windowSessions: readonly HistorySession[],
  allSessions: readonly HistorySession[],
  now: Date,
): AnalyticsSummary {
  const scored = scoredSessions(windowSessions);
  const totalMinutes = scored.reduce((sum, session) => sum + session.durationMinutes, 0);
  const coinsEarned = windowSessions.reduce((sum, session) => sum + Math.max(0, session.pointsEarned), 0);
  const averageFocus = weightedAverageFocus(windowSessions);
  const days = allSessions
    .map(historySessionDay)
    .filter((day): day is string => day !== null);
  return {
    totalMinutes,
    averageFocus,
    averageGrade: scored.length === 0 ? "—" : focusGrade(averageFocus),
    averageGradeScore: averageFocus,
    streak: streakFromLocalDays(days, now),
    sessionCount: windowSessions.length,
    coinsEarned,
  };
}

export function buildDailyTrend(
  sessions: readonly HistorySession[],
  window: HistoryWindow,
  now: Date,
): TrendPoint[] {
  const today = localDayKey(now);
  const windowed = filterSessionsByWindow(sessions, window, now);
  const buckets = new Map<string, HistorySession[]>();
  for (const session of windowed) {
    const day = historySessionDay(session);
    if (!day) continue;
    const list = buckets.get(day) ?? [];
    list.push(session);
    buckets.set(day, list);
  }

  let start = windowStartKey(window, now);
  if (start === null) {
    const days = [...buckets.keys()].sort();
    start = days[0] ?? today;
  }

  return eachDayKey(start, today).map((key) => {
    const daySessions = buckets.get(key) ?? [];
    const minutes = daySessions.reduce((sum, session) => sum + Math.max(0, session.durationMinutes), 0);
    const coins = daySessions.reduce((sum, session) => sum + Math.max(0, session.pointsEarned), 0);
    const focus = scoredSessions(daySessions).length === 0 ? null : weightedAverageFocus(daySessions);
    return {
      key,
      minutes,
      focus,
      grade: focus === null ? null : focusGrade(focus),
      sessionCount: daySessions.length,
      coins,
    };
  });
}

export function trendDaysWithData(points: readonly TrendPoint[]): number {
  return points.filter((point) => point.sessionCount > 0).length;
}

export function subjectShares(sessions: readonly HistorySession[]): SubjectShare[] {
  const minutesBySubject = new Map<string, number>();
  for (const session of sessions) {
    const tags = sessionSubjectTags(session);
    const slice = Math.max(0, session.durationMinutes) / tags.length;
    for (const tag of tags) {
      minutesBySubject.set(tag, (minutesBySubject.get(tag) ?? 0) + slice);
    }
  }
  const total = [...minutesBySubject.values()].reduce((sum, minutes) => sum + minutes, 0);
  return [...minutesBySubject.entries()]
    .map(([subject, minutes]) => ({
      subject,
      minutes,
      share: total > 0 ? minutes / total : 0,
    }))
    .sort((left, right) => right.minutes - left.minutes || left.subject.localeCompare(right.subject));
}

export function trendValue(point: TrendPoint, metric: TrendMetric): number | null {
  if (metric === "time") return point.minutes;
  if (metric === "coins") return point.coins;
  return point.focus;
}

export function trendTooltip(point: TrendPoint, metric: TrendMetric): string {
  if (metric === "time") return `${point.key} · ${Math.round(point.minutes)}m`;
  if (metric === "coins") return `${point.key} · +${Math.round(point.coins)} coins`;
  if (point.focus === null) return `${point.key} · no sessions`;
  if (metric === "grade") return `${point.key} · ${point.grade} · ${point.focus}`;
  return `${point.key} · ${point.focus}%`;
}
