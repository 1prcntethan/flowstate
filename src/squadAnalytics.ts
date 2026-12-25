import { focusGrade } from "./history";
import type { SubjectShare } from "./historyAnalytics";
import { eachDayKey, HISTORY_RETENTION_DAYS, shiftDayKey } from "./historyAnalytics";
import type { DailyRollup, DayBucket, LeaderboardEntry, SubjectDaily } from "./leaderboard";

export type SquadWindow = "7D" | "30D";
export type SquadTrendMetric = "hours" | "grade";
export const SQUAD_RETENTION_DAYS = HISTORY_RETENTION_DAYS;

export type SquadSummaryStats = {
  totalMinutes: number;
  averageGrade: string;
  averageGradeScore: number;
  activeMembers: number;
  memberCount: number;
};

export type ConsistencyCell = {
  key: string;
  studied: boolean;
  minutes: number;
};

export type ConsistencyRow = {
  username: string | null;
  isSelf: boolean;
  streak: number;
  days: ConsistencyCell[];
};

export type SquadTrendPoint = {
  key: string;
  minutes: number;
  gradeScore: number | null;
  grade: string | null;
  sessionCount: number;
};

export type SquadMemberTrendSeries = {
  id: string;
  label: string;
  isSelf: boolean;
  points: SquadTrendPoint[];
};

export type MemberWindowStats = {
  minutes: number;
  sessions: number;
  gradedMinutes: number;
  averageGrade: string;
  averageGradeScore: number;
  studiedToday: boolean;
};

function windowDays(window: SquadWindow): number {
  return window === "7D" ? 7 : 30;
}

export function windowKeys(window: SquadWindow, endKey: string): string[] {
  return eachDayKey(shiftDayKey(endKey, -(windowDays(window) - 1)), endKey);
}

export function shiftedWindowEnd(window: SquadWindow, todayKey: string, offset: number): string {
  return shiftDayKey(todayKey, -Math.max(0, offset) * windowDays(window));
}

export function canPageSquadWindow(
  window: SquadWindow,
  todayKey: string,
  offset: number,
): { prev: boolean; next: boolean } {
  const nextEnd = shiftedWindowEnd(window, todayKey, offset + 1);
  const nextStart = shiftDayKey(nextEnd, -(windowDays(window) - 1));
  const earliest = shiftDayKey(todayKey, -(SQUAD_RETENTION_DAYS - 1));
  return {
    prev: nextStart >= earliest,
    next: offset > 0,
  };
}

function bucket(rollup: DailyRollup, day: string): DayBucket | null {
  return rollup[day] ?? null;
}

function dayBucketFor(
  entry: {
    dailyRollup: DailyRollup;
    todayMinutes: number;
  },
  day: string,
  todayKey: string,
): DayBucket | null {
  const existing = bucket(entry.dailyRollup, day);
  if (existing && (existing.minutes > 0 || existing.sessions > 0)) return existing;
  if (day === todayKey && entry.todayMinutes > 0) {
    return {
      minutes: entry.todayMinutes,
      sessions: existing?.sessions ?? 0,
      focusSum: existing?.focusSum ?? 0,
      gradeSum: existing?.gradeSum ?? 0,
    };
  }
  return existing;
}

export function memberWindowStats(
  entry: {
    dailyRollup: DailyRollup;
    todayMinutes: number;
    studiedToday?: boolean;
  },
  window: SquadWindow,
  endKey: string,
  todayKey = endKey,
): MemberWindowStats {
  let minutes = 0;
  let sessions = 0;
  let gradedMinutes = 0;
  let weightedGrade = 0;
  for (const day of windowKeys(window, endKey)) {
    const dayBucket = dayBucketFor(entry, day, todayKey);
    if (!dayBucket) continue;
    minutes += dayBucket.minutes;
    sessions += dayBucket.sessions;
    if (dayBucket.minutes <= 0 || dayBucket.sessions <= 0) continue;
    const dailyScore = dayBucket.gradeSum / dayBucket.sessions;
    weightedGrade += dailyScore * dayBucket.minutes;
    gradedMinutes += dayBucket.minutes;
  }
  const averageGradeScore = gradedMinutes > 0 ? Math.round(weightedGrade / gradedMinutes) : 0;
  return {
    minutes,
    sessions,
    gradedMinutes,
    averageGrade: gradedMinutes > 0 ? focusGrade(averageGradeScore) : "—",
    averageGradeScore,
    studiedToday:
      entry.studiedToday === true || (bucket(entry.dailyRollup, todayKey)?.minutes ?? 0) > 0 || entry.todayMinutes > 0,
  };
}

export function squadSummary(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  endKey: string,
  todayKey = endKey,
): SquadSummaryStats {
  let totalMinutes = 0;
  let gradedMinutes = 0;
  let weightedGrade = 0;
  let activeMembers = 0;
  for (const member of members) {
    const stats = memberWindowStats(member, window, endKey, todayKey);
    totalMinutes += stats.minutes;
    if (stats.gradedMinutes > 0) {
      weightedGrade += stats.averageGradeScore * stats.gradedMinutes;
      gradedMinutes += stats.gradedMinutes;
    }
    if (stats.minutes > 0) activeMembers += 1;
  }
  const averageGradeScore = gradedMinutes > 0 ? Math.round(weightedGrade / gradedMinutes) : 0;
  return {
    totalMinutes,
    averageGrade: gradedMinutes > 0 ? focusGrade(averageGradeScore) : "—",
    averageGradeScore,
    activeMembers,
    memberCount: members.length,
  };
}

export function consistencyGrid(
  members: readonly LeaderboardEntry[],
  endKey: string,
  todayKey = endKey,
): ConsistencyRow[] {
  const days = windowKeys("7D", endKey);
  return members.map((member) => ({
    username: member.username,
    isSelf: member.isSelf,
    streak: member.streak,
    days: days.map((key) => {
      const minutes = dayBucketFor(member, key, todayKey)?.minutes ?? 0;
      return { key, studied: minutes > 0, minutes };
    }),
  }));
}

export function squadTrendPoints(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  endKey: string,
  username?: string | null,
  todayKey = endKey,
): SquadTrendPoint[] {
  const selected = username
    ? members.filter((member) => member.username === username)
    : members;
  return windowKeys(window, endKey).map((key) => {
    let minutes = 0;
    let sessions = 0;
    let gradeSum = 0;
    for (const member of selected) {
      const dayBucket = dayBucketFor(member, key, todayKey);
      if (!dayBucket) continue;
      minutes += dayBucket.minutes;
      sessions += dayBucket.sessions;
      gradeSum += dayBucket.gradeSum;
    }
    const gradeScore = sessions > 0 && minutes > 0 ? Math.round(gradeSum / sessions) : null;
    return {
      key,
      minutes,
      gradeScore,
      grade: gradeScore === null ? null : focusGrade(gradeScore),
      sessionCount: sessions,
    };
  });
}

export function squadMemberTrendSeries(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  endKey: string,
  todayKey = endKey,
): SquadMemberTrendSeries[] {
  return members.map((member, index) => ({
    id: member.username ?? `self-${index}`,
    label: member.isSelf ? "You" : member.username ? `@${member.username}` : "No username",
    isSelf: member.isSelf,
    points: windowKeys(window, endKey).map((key) => {
      const dayBucket = dayBucketFor(member, key, todayKey);
      const sessions = dayBucket?.sessions ?? 0;
      const minutes = dayBucket?.minutes ?? 0;
      const gradeScore =
        sessions > 0 && minutes > 0 && dayBucket ? Math.round(dayBucket.gradeSum / sessions) : null;
      return {
        key,
        minutes,
        gradeScore,
        grade: gradeScore === null ? null : focusGrade(gradeScore),
        sessionCount: sessions,
      };
    }),
  }));
}

export function squadTrendDaysWithData(points: readonly SquadTrendPoint[]): number {
  return points.filter((point) => point.sessionCount > 0 || point.minutes > 0).length;
}

export function squadSeriesDaysWithData(series: readonly SquadMemberTrendSeries[]): number {
  const days = new Set<string>();
  for (const row of series) {
    for (const point of row.points) {
      if (point.sessionCount > 0 || point.minutes > 0) days.add(point.key);
    }
  }
  return days.size;
}

export function squadTrendValue(point: SquadTrendPoint, metric: SquadTrendMetric): number | null {
  if (metric === "hours") return point.minutes;
  return point.gradeScore;
}

export function squadTrendTooltip(point: SquadTrendPoint, metric: SquadTrendMetric): string {
  if (metric === "hours") return `${point.key} · ${Math.round(point.minutes)}m`;
  if (point.gradeScore === null) return `${point.key} · no sessions`;
  return `${point.key} · ${point.grade} · ${point.gradeScore}`;
}

function addSubjectMinutes(totals: Map<string, number>, subjects: Record<string, number> | undefined): void {
  if (!subjects) return;
  for (const [subject, minutes] of Object.entries(subjects)) {
    totals.set(subject, (totals.get(subject) ?? 0) + Math.max(0, minutes));
  }
}

function memberHasSubjectDaily(member: Pick<LeaderboardEntry, "subjectDaily">): boolean {
  return Boolean(member.subjectDaily && Object.keys(member.subjectDaily).length > 0);
}

export function squadSubjectShares(
  members: readonly Pick<LeaderboardEntry, "subjectMinutes" | "subjectDaily">[],
  days?: readonly string[],
): { shares: SubjectShare[]; totalMinutes: number } {
  const totals = new Map<string, number>();
  for (const member of members) {
    if (days && memberHasSubjectDaily(member)) {
      for (const day of days) addSubjectMinutes(totals, member.subjectDaily?.[day]);
      continue;
    }
    addSubjectMinutes(totals, member.subjectMinutes);
  }
  const totalMinutes = [...totals.values()].reduce((sum, minutes) => sum + minutes, 0);
  const shares = [...totals.entries()]
    .map(([subject, minutes]) => ({
      subject,
      minutes,
      share: totalMinutes > 0 ? minutes / totalMinutes : 0,
    }))
    .sort((left, right) => right.minutes - left.minutes || left.subject.localeCompare(right.subject));
  return { shares, totalMinutes };
}

export function rankSquadMembers(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  endKey: string,
  todayKey = endKey,
): Array<LeaderboardEntry & { rank: number; windowMinutes: number; averageGrade: string }> {
  return [...members]
    .map((member) => {
      const stats = memberWindowStats(member, window, endKey, todayKey);
      return { ...member, windowMinutes: stats.minutes, averageGrade: stats.averageGrade };
    })
    .sort((left, right) => {
      if (right.windowMinutes !== left.windowMinutes) return right.windowMinutes - left.windowMinutes;
      if (right.todayMinutes !== left.todayMinutes) return right.todayMinutes - left.todayMinutes;
      return String(left.username ?? "").localeCompare(String(right.username ?? ""));
    })
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export type { SubjectDaily };
