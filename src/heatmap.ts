import { localDayKey } from "./localDay";

export type HeatmapSession = {
  sessionId?: unknown;
  todayKey?: unknown;
  durationMinutes?: unknown;
  focusScore?: unknown;
  noData?: unknown;
  totalCaptures?: unknown;
  trackingEnabled?: unknown;
};

export type HeatmapIntensity = 0 | 1 | 2 | 3 | 4;

export type HeatmapDay = {
  key: string;
  /** False for the pad cells that line the first and last week up with Sunday. */
  inRange: boolean;
  minutes: number;
  sessionCount: number;
  /** Duration-weighted average focus (0-100) for the day, or null when no session that day was scored. */
  focusScore: number | null;
  intensity: HeatmapIntensity;
};

export type YearMonthLabel = {
  /** Index of the week column the label sits above. */
  column: number;
  label: string;
};

export type YearHeatmap = {
  startKey: string;
  endKey: string;
  label: string;
  /** One entry per week column; each column holds 7 days, Sunday first. */
  weeks: HeatmapDay[][];
  monthLabels: YearMonthLabel[];
};

type DayBucket = {
  minutes: number;
  sessionCount: number;
  scoredCount: number;
  scoredMinutes: number;
  weightedFocus: number;
  focusSum: number;
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function sessionStudyDay(row: HeatmapSession): string | null {
  if (typeof row.todayKey === "string" && DAY_KEY_PATTERN.test(row.todayKey)) {
    return row.todayKey;
  }
  if (typeof row.sessionId !== "string" || !row.sessionId.startsWith("SESSION#")) return null;
  const date = new Date(row.sessionId.slice("SESSION#".length));
  return Number.isNaN(date.getTime()) ? null : localDayKey(date);
}

export function sessionMinutes(row: HeatmapSession): number {
  return typeof row.durationMinutes === "number" && Number.isFinite(row.durationMinutes)
    ? Math.max(0, row.durationMinutes)
    : 0;
}

export function studyDaysFromSessions(sessions: readonly HeatmapSession[]): string[] {
  const days = new Set<string>();
  for (const session of sessions) {
    const day = sessionStudyDay(session);
    if (day) days.add(day);
  }
  return [...days];
}

export function bucketSessionsByDay(
  sessions: readonly HeatmapSession[],
): Map<string, { minutes: number; sessionCount: number }> {
  const buckets = new Map<string, { minutes: number; sessionCount: number }>();
  for (const session of sessions) {
    const day = sessionStudyDay(session);
    if (!day) continue;
    const current = buckets.get(day) ?? { minutes: 0, sessionCount: 0 };
    current.minutes += sessionMinutes(session);
    current.sessionCount += 1;
    buckets.set(day, current);
  }
  return buckets;
}

/**
 * A session's focus score (0-100), or null when the session was not scored.
 * NO DATA sessions (noData === true or focusScore === null) and legacy
 * zero-check sessions (totalCaptures === 0) are never counted.
 */
export function sessionFocusScore(row: HeatmapSession): number | null {
  if (row.noData === true || row.focusScore === null) return null;
  if ("trackingEnabled" in row && row.trackingEnabled === false) return null;
  if (row.totalCaptures === 0) return null;
  if (typeof row.focusScore !== "number" || !Number.isFinite(row.focusScore)) return null;
  return Math.min(100, Math.max(0, row.focusScore));
}

function bucketFocusByDay(sessions: readonly HeatmapSession[]): Map<string, DayBucket> {
  const buckets = new Map<string, DayBucket>();
  for (const session of sessions) {
    const day = sessionStudyDay(session);
    if (!day) continue;
    const current = buckets.get(day) ?? {
      minutes: 0,
      sessionCount: 0,
      scoredCount: 0,
      scoredMinutes: 0,
      weightedFocus: 0,
      focusSum: 0,
    };
    const minutes = sessionMinutes(session);
    current.minutes += minutes;
    current.sessionCount += 1;
    const focus = sessionFocusScore(session);
    if (focus !== null) {
      current.scoredCount += 1;
      current.scoredMinutes += minutes;
      current.weightedFocus += focus * minutes;
      current.focusSum += focus;
    }
    buckets.set(day, current);
  }
  return buckets;
}

/**
 * Duration-weighted average focus for a day, using the same rule as
 * weightedAverageFocus in historyAnalytics: weight by minutes, and fall back
 * to a plain average when the scored sessions add up to 0 minutes.
 */
function dayFocusScore(bucket: DayBucket | undefined): number | null {
  if (!bucket || bucket.scoredCount === 0) return null;
  if (bucket.scoredMinutes <= 0) return Math.round(bucket.focusSum / bucket.scoredCount);
  return Math.round(bucket.weightedFocus / bucket.scoredMinutes);
}

/** Fixed bands: 0 = no scored sessions, 1 = below 60, 2 = 60-74, 3 = 75-89, 4 = 90-100. */
export function focusIntensity(focusScore: number | null): HeatmapIntensity {
  if (focusScore === null || !Number.isFinite(focusScore)) return 0;
  if (focusScore < 60) return 1;
  if (focusScore < 75) return 2;
  if (focusScore < 90) return 3;
  return 4;
}

export function formatHeatmapDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  return hours === 0 ? `${rest}m` : `${hours}h ${rest}m`;
}

export function heatmapTooltip(day: HeatmapDay): string {
  if (day.sessionCount === 0) return `${day.key} · no sessions`;
  const sessions = day.sessionCount === 1 ? "1 session" : `${day.sessionCount} sessions`;
  const focus = day.focusScore === null ? "no focus data" : `${day.focusScore}% focus`;
  return `${day.key} · ${focus} · ${formatHeatmapDuration(day.minutes)} · ${sessions}`;
}

function addDays(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

/**
 * The same calendar date one year earlier, in local time. Feb 29 maps to
 * Feb 28 when the earlier year is not a leap year.
 */
export function rollingYearStart(now: Date): Date {
  const year = now.getFullYear() - 1;
  const month = now.getMonth();
  const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(now.getDate(), lastDayOfMonth));
}

function emptyCell(key: string): HeatmapDay {
  return { key, inRange: false, minutes: 0, sessionCount: 0, focusScore: null, intensity: 0 };
}

function formatShortDate(date: Date): string {
  return `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** GitHub-style grid for the rolling year that ends today (local time), both ends included. */
export function buildYearHeatmap(sessions: readonly HeatmapSession[], now: Date): YearHeatmap {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = rollingYearStart(end);
  const startKey = localDayKey(start);
  const endKey = localDayKey(end);
  const buckets = bucketFocusByDay(sessions);

  const weeks: HeatmapDay[][] = [];
  const monthLabels: YearMonthLabel[] = [];
  let column: HeatmapDay[] = [];

  for (let weekday = 0; weekday < start.getDay(); weekday += 1) {
    column.push(emptyCell(`pad-start-${weekday}`));
  }

  let previousMonth = -1;
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
    const key = localDayKey(cursor);
    const bucket = buckets.get(key);
    const focusScore = dayFocusScore(bucket);

    if (cursor.getMonth() !== previousMonth) {
      previousMonth = cursor.getMonth();
      const columnIndex = weeks.length;
      const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
      const daysLeftInMonth = daysInMonth - cursor.getDate() + 1;
      // Skip labels closer than 3 columns to the previous one, and a first
      // column that only holds a sliver of a month.
      const last = monthLabels[monthLabels.length - 1];
      const tooClose = last !== undefined && columnIndex - last.column < 3;
      const firstColumnSliver = columnIndex === 0 && daysLeftInMonth < 3;
      if (!tooClose && !firstColumnSliver) {
        monthLabels.push({ column: columnIndex, label: SHORT_MONTHS[cursor.getMonth()] });
      }
    }

    column.push({
      key,
      inRange: true,
      minutes: bucket?.minutes ?? 0,
      sessionCount: bucket?.sessionCount ?? 0,
      focusScore,
      intensity: focusIntensity(focusScore),
    });
    if (column.length === 7) {
      weeks.push(column);
      column = [];
    }
  }

  if (column.length > 0) {
    let pad = 0;
    while (column.length < 7) {
      column.push(emptyCell(`pad-end-${pad}`));
      pad += 1;
    }
    weeks.push(column);
  }

  return {
    startKey,
    endKey,
    label: `${formatShortDate(start)} – ${formatShortDate(end)}`,
    weeks,
    monthLabels,
  };
}