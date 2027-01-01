import { isDayKey } from "./validate";

export const ROLLUP_DAYS = 365;
export const RECENT_SUBJECT_CAP = 5;
export const SUBJECT_MINUTE_CAP = 20;

export type DayBucket = {
  minutes: number;
  sessions: number;
  focusSum: number;
  gradeSum: number;
};

export type DailyRollup = Record<string, DayBucket>;
export type SubjectDaily = Record<string, Record<string, number>>;

export type RollupState = {
  dailyRollup: DailyRollup;
  recentSubjects: string[];
  subjectDaily: SubjectDaily;
};

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function emptyRollups(): RollupState {
  return { dailyRollup: {}, recentSubjects: [], subjectDaily: {} };
}

export function shiftDayKey(key: string, deltaDays: number): string {
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

export function windowStartKey(todayKey: string, days: number): string {
  return shiftDayKey(todayKey, -(Math.max(1, days) - 1));
}

export function readDailyRollup(value: unknown): DailyRollup {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: DailyRollup = {};
  for (const [day, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isDayKey(day) || !raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    out[day] = {
      minutes: Math.max(0, finite(row.minutes)),
      sessions: Math.max(0, Math.round(finite(row.sessions))),
      focusSum: Math.max(0, finite(row.focusSum)),
      gradeSum: Math.max(0, finite(row.gradeSum)),
    };
  }
  return out;
}

export function readRecentSubjects(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const subjects: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const subject = item.trim();
    if (!subject || subject.length > 60 || seen.has(subject)) continue;
    seen.add(subject);
    subjects.push(subject);
    if (subjects.length >= RECENT_SUBJECT_CAP) break;
  }
  return subjects;
}

export function readSubjectDaily(value: unknown): SubjectDaily {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: SubjectDaily = {};
  for (const [day, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isDayKey(day) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const subjects: Record<string, number> = {};
    for (const [subject, minutes] of Object.entries(raw as Record<string, unknown>)) {
      const name = subject.trim();
      if (!name || name.length > 60) continue;
      const valueMinutes = Math.max(0, finite(minutes));
      if (valueMinutes > 0) subjects[name] = valueMinutes;
    }
    if (Object.keys(subjects).length > 0) out[day] = subjects;
  }
  return out;
}

export function pruneDailyRollup(rollup: DailyRollup, todayKey: string): DailyRollup {
  const start = windowStartKey(todayKey, ROLLUP_DAYS);
  const next: DailyRollup = {};
  for (const [day, bucket] of Object.entries(rollup)) {
    if (day >= start && day <= todayKey) next[day] = bucket;
  }
  return next;
}

export function pruneSubjectDaily(subjectDaily: SubjectDaily, todayKey: string): SubjectDaily {
  const start = windowStartKey(todayKey, ROLLUP_DAYS);
  const next: SubjectDaily = {};
  for (const [day, subjects] of Object.entries(subjectDaily)) {
    if (day >= start && day <= todayKey) next[day] = subjects;
  }
  return next;
}

export function subjectMinutesFromDaily(subjectDaily: SubjectDaily, todayKey: string): Record<string, number> {
  const pruned = pruneSubjectDaily(subjectDaily, todayKey);
  const totals = new Map<string, number>();
  for (const subjects of Object.values(pruned)) {
    for (const [subject, minutes] of Object.entries(subjects)) {
      totals.set(subject, (totals.get(subject) ?? 0) + minutes);
    }
  }
  return Object.fromEntries(
    [...totals.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, SUBJECT_MINUTE_CAP),
  );
}

export function applySessionRollups(
  current: RollupState,
  session: {
    todayKey: string;
    durationMinutes: number;
    onTaskPercent: number;
    subject: string;
    subjects?: string[];
    trackingEnabled?: boolean;
    noData?: boolean;
    skipRanking?: boolean;
  },
): RollupState {
  const dailyRollup = pruneDailyRollup(readDailyRollup(current.dailyRollup), session.todayKey);
  const subjectDaily = pruneSubjectDaily(readSubjectDaily(current.subjectDaily), session.todayKey);
  const bucket = dailyRollup[session.todayKey] ?? { minutes: 0, sessions: 0, focusSum: 0, gradeSum: 0 };
  const scored = session.trackingEnabled !== false && session.noData !== true;
  const rankedMinutes =
    session.skipRanking === true || session.trackingEnabled === false || session.noData === true
      ? 0
      : session.durationMinutes;
  dailyRollup[session.todayKey] = {
    minutes: bucket.minutes + rankedMinutes,
    sessions: bucket.sessions + (scored ? 1 : 0),
    focusSum: bucket.focusSum + (scored ? session.onTaskPercent : 0),
    gradeSum: bucket.gradeSum + (scored ? session.onTaskPercent : 0),
  };

  const subjects = (session.subjects && session.subjects.length > 0 ? session.subjects : [session.subject])
    .map((item) => item.trim())
    .filter(Boolean);
  if (rankedMinutes > 0) {
    const daySubjects = { ...(subjectDaily[session.todayKey] ?? {}) };
    const slice = subjects.length > 0 ? rankedMinutes / subjects.length : 0;
    for (const subject of subjects) {
      daySubjects[subject] = (daySubjects[subject] ?? 0) + slice;
    }
    subjectDaily[session.todayKey] = daySubjects;
  }

  const recentSubjects = [...subjects, ...readRecentSubjects(current.recentSubjects).filter((item) => !subjects.includes(item))].slice(
    0,
    RECENT_SUBJECT_CAP,
  );

  return {
    dailyRollup: pruneDailyRollup(dailyRollup, session.todayKey),
    recentSubjects,
    subjectDaily: pruneSubjectDaily(subjectDaily, session.todayKey),
  };
}

export function publicRollups(state: RollupState, todayKey?: string): {
  dailyRollup: DailyRollup;
  recentSubjects: string[];
  subjectMinutes: Record<string, number>;
  subjectDaily: SubjectDaily;
} {
  const anchor = todayKey && isDayKey(todayKey) ? todayKey : latestDay(state) ?? "";
  const dailyRollup = anchor ? pruneDailyRollup(state.dailyRollup, anchor) : state.dailyRollup;
  const subjectDaily = anchor ? pruneSubjectDaily(state.subjectDaily, anchor) : state.subjectDaily;
  return {
    dailyRollup,
    recentSubjects: readRecentSubjects(state.recentSubjects),
    subjectMinutes: anchor ? subjectMinutesFromDaily(state.subjectDaily, anchor) : {},
    subjectDaily,
  };
}

function latestDay(state: RollupState): string | null {
  const days = [...Object.keys(state.dailyRollup), ...Object.keys(state.subjectDaily)].sort();
  return days[days.length - 1] ?? null;
}
