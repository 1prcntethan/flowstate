/** Local calendar day as YYYY-MM-DD. Not a UTC date prefix. */
export function localDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftLocalDay(key: string, deltaDays: number): string {
  const [year, month, day] = key.split("-").map((part) => Number(part));
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + deltaDays);
  return localDayKey(date);
}

/**
 * Session-id bounds for the local calendar day that contains `now`.
 * Matches the previous dashboard query: local midnight through the next
 * local midnight, expressed as UTC ISO strings so they sort with session ids.
 */
export function todaySessionIdRange(now: Date): { start: string; end: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return {
    start: `SESSION#${start.toISOString()}`,
    end: `SESSION#${end.toISOString()}`,
  };
}

/** Local midnight bounds as ISO timestamps for `GET /sessions?range=today`. */
export function todaySessionBounds(now: Date): { todayStart: string; todayEnd: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return { todayStart: start.toISOString(), todayEnd: end.toISOString() };
}

/** Local midnight bounds for an inclusive YYYY-MM-DD span, as ISO timestamps. */
export function sessionBoundsForDayKeys(startKey: string, endKey: string): { start: string; end: string } {
  const [startYear, startMonth, startDay] = startKey.split("-").map((part) => Number(part));
  const [endYear, endMonth, endDay] = endKey.split("-").map((part) => Number(part));
  const start = new Date(startYear, startMonth - 1, startDay, 0, 0, 0, 0);
  const end = new Date(endYear, endMonth - 1, endDay + 1, 0, 0, 0, 0);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** ISO week key `YYYY-Www` for the local calendar date. */
export function isoWeekKey(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * Consecutive local days that have a scored session.
 * Counts back from today when today is present, otherwise from yesterday,
 * so the streak stays up until the local day ends. A gap older than yesterday is 0.
 * Not persisted. Phase 4 should run the same rule on the server.
 */
export function streakFromLocalDays(days: readonly string[], today: Date): number {
  const present = new Set(days);
  const todayKey = localDayKey(today);
  const yesterdayKey = shiftLocalDay(todayKey, -1);
  let cursor: string | null = present.has(todayKey)
    ? todayKey
    : present.has(yesterdayKey)
      ? yesterdayKey
      : null;
  if (!cursor) return 0;
  let count = 0;
  while (present.has(cursor)) {
    count += 1;
    cursor = shiftLocalDay(cursor, -1);
  }
  return count;
}
