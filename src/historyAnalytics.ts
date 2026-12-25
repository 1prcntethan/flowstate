import { localDayKey, streakFromLocalDays } from "./localDay";
import { focusGrade, sessionDate, type HistorySession } from "./history";

export type HistoryWindow = "7D" | "30D" | "All";
export type TrendMetric = "time" | "focus" | "grade" | "coins";
export const HISTORY_RETENTION_DAYS = 365;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

export function historyWindowDays(window: HistoryWindow): number | null {
  if (window === "All") return null;
  return window === "7D" ? 7 : 30;
}

export function historyWindowEndKey(window: HistoryWindow, now: Date, offset = 0): string {
  const today = localDayKey(now);
  const days = historyWindowDays(window);
  if (days === null) return today;
  return shiftDayKey(today, -Math.max(0, offset) * days);
}

export function windowStartKey(window: HistoryWindow, now: Date, offset = 0): string | null {
  const today = localDayKey(now);
  const days = historyWindowDays(window);
  if (days === null) return shiftDayKey(today, -(HISTORY_RETENTION_DAYS - 1));
  return shiftDayKey(historyWindowEndKey(window, now, offset), -(days - 1));
}

export function historyFetchSpan(
  window: HistoryWindow,
  now: Date,
  offset = 0,
): { startKey: string; endKey: string } {
  const endKey = historyWindowEndKey(window, now, offset);
  const startKey = windowStartKey(window, now, offset) ?? endKey;
  return { startKey, endKey };
}

export function canPageHistoryWindow(
  window: HistoryWindow,
  now: Date,
  offset: number,
): { prev: boolean; next: boolean } {
  if (window === "All") return { prev: false, next: false };
  const nextStart = windowStartKey(window, now, offset + 1);
  const earliest = shiftDayKey(localDayKey(now), -(HISTORY_RETENTION_DAYS - 1));
  return {
    prev: Boolean(nextStart && nextStart >= earliest),
    next: offset > 0,
  };
}

export function formatDayRange(startKey: string, endKey: string): string {
  const start = parseDay(startKey);
  const end = parseDay(endKey);
  const left = `${SHORT_MONTHS[start.getMonth()]} ${start.getDate()}`;
  const right = `${SHORT_MONTHS[end.getMonth()]} ${end.getDate()}`;
  if (start.getFullYear() !== end.getFullYear()) {
    return `${left}, ${start.getFullYear()} – ${right}, ${end.getFullYear()}`;
  }
  return `${left} – ${right}`;
}

export function filterSessionsByWindow(
  sessions: readonly HistorySession[],
  window: HistoryWindow,
  now: Date,
  offset = 0,
): HistorySession[] {
  const end = historyWindowEndKey(window, now, offset);
  const start = windowStartKey(window, now, offset);
  return sessions.filter((session) => {
    const day = historySessionDay(session);
    if (!day || day > end) return false;
    return start === null || day >= start;
  });
}

function scoredSessions(sessions: readonly HistorySession[]): HistorySession[] {
  return sessions.filter((session) => session.durationMinutes > 0 && session.focusScore !== null);
}

export function weightedAverageFocus(sessions: readonly HistorySession[]): number {
  const scored = scoredSessions(sessions);
  const totalMinutes = scored.reduce((sum, session) => sum + session.durationMinutes, 0);
  if (scored.length === 0 || totalMinutes <= 0) return 0;
  const weighted = scored.reduce((sum, session) => sum + (session.focusScore ?? 0) * session.durationMinutes, 0);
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
  offset = 0,
): TrendPoint[] {
  const end = historyWindowEndKey(window, now, offset);
  const windowed = filterSessionsByWindow(sessions, window, now, offset);
  const buckets = new Map<string, HistorySession[]>();
  for (const session of windowed) {
    const day = historySessionDay(session);
    if (!day) continue;
    const list = buckets.get(day) ?? [];
    list.push(session);
    buckets.set(day, list);
  }

  let start = window === "All" ? null : windowStartKey(window, now, offset);
  if (start === null) {
    const days = [...buckets.keys()].sort();
    start = days[0] ?? end;
  }

  return eachDayKey(start, end).map((key) => {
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
