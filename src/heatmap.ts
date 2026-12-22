import { localDayKey } from "./localDay";

export type HeatmapSession = {
  sessionId?: unknown;
  todayKey?: unknown;
  durationMinutes?: unknown;
};

export type HeatmapDay = {
  key: string;
  day: number;
  inMonth: boolean;
  minutes: number;
  sessionCount: number;
  intensity: 0 | 1 | 2 | 3 | 4;
};

export type MonthHeatmap = {
  year: number;
  month: number;
  label: string;
  weeks: HeatmapDay[][];
  peakMinutes: number;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function sessionStudyDay(row: HeatmapSession): string | null {
  if (typeof row.todayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.todayKey)) {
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

export function heatmapIntensity(minutes: number, peakMinutes: number): 0 | 1 | 2 | 3 | 4 {
  if (minutes <= 0 || peakMinutes <= 0) return 0;
  const ratio = minutes / peakMinutes;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function heatmapTooltip(day: HeatmapDay): string {
  const sessions = day.sessionCount === 1 ? "1 session" : `${day.sessionCount} sessions`;
  return `${day.key} · ${Math.round(day.minutes)}m · ${sessions}`;
}

function padDay(year: number, monthIndex: number, day: number): string {
  return localDayKey(new Date(year, monthIndex, day));
}

export function buildMonthHeatmap(sessions: readonly HeatmapSession[], now: Date): MonthHeatmap {
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const buckets = bucketSessionsByDay(sessions);
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const startPad = first.getDay();
  const cells: HeatmapDay[] = [];

  for (let index = 0; index < startPad; index += 1) {
    cells.push({
      key: `pad-start-${index}`,
      day: 0,
      inMonth: false,
      minutes: 0,
      sessionCount: 0,
      intensity: 0,
    });
  }

  let peakMinutes = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = padDay(year, monthIndex, day);
    const bucket = buckets.get(key);
    const minutes = bucket?.minutes ?? 0;
    peakMinutes = Math.max(peakMinutes, minutes);
    cells.push({
      key,
      day,
      inMonth: true,
      minutes,
      sessionCount: bucket?.sessionCount ?? 0,
      intensity: 0,
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({
      key: `pad-end-${cells.length}`,
      day: 0,
      inMonth: false,
      minutes: 0,
      sessionCount: 0,
      intensity: 0,
    });
  }

  for (const cell of cells) {
    if (cell.inMonth) cell.intensity = heatmapIntensity(cell.minutes, peakMinutes);
  }

  const weeks: HeatmapDay[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }

  return {
    year,
    month: monthIndex + 1,
    label: `${MONTHS[monthIndex]} ${year}`,
    weeks,
    peakMinutes,
  };
}
