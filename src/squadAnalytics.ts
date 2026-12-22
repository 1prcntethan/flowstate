import { focusGrade } from "./history";
import type { SubjectShare } from "./historyAnalytics";
import { eachDayKey, shiftDayKey } from "./historyAnalytics";
import type { DailyRollup, DayBucket, LeaderboardEntry } from "./leaderboard";

export type SquadWindow = "7D" | "14D";
export type SquadTrendMetric = "hours" | "grade";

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

export type MemberWindowStats = {
  minutes: number;
  sessions: number;
  averageGrade: string;
  averageGradeScore: number;
  studiedToday: boolean;
};

function windowDays(window: SquadWindow): number {
  return window === "7D" ? 7 : 14;
}

export function windowKeys(window: SquadWindow, todayKey: string): string[] {
  return eachDayKey(shiftDayKey(todayKey, -(windowDays(window) - 1)), todayKey);
}

function bucket(rollup: DailyRollup, day: string): DayBucket | null {
  return rollup[day] ?? null;
}

export function memberWindowStats(
  entry: {
    dailyRollup: DailyRollup;
    todayMinutes: number;
    studiedToday?: boolean;
  },
  window: SquadWindow,
  todayKey: string,
): MemberWindowStats {
  let minutes = 0;
  let sessions = 0;
  let gradeSum = 0;
  for (const day of windowKeys(window, todayKey)) {
    const dayBucket = bucket(entry.dailyRollup, day);
    if (!dayBucket) continue;
    minutes += dayBucket.minutes;
    sessions += dayBucket.sessions;
    gradeSum += dayBucket.gradeSum;
  }
  const averageGradeScore = sessions > 0 ? Math.round(gradeSum / sessions) : 0;
  return {
    minutes,
    sessions,
    averageGrade: sessions > 0 ? focusGrade(averageGradeScore) : "—",
    averageGradeScore,
    studiedToday:
      entry.studiedToday === true || (bucket(entry.dailyRollup, todayKey)?.minutes ?? 0) > 0 || entry.todayMinutes > 0,
  };
}

export function squadSummary(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  todayKey: string,
): SquadSummaryStats {
  let totalMinutes = 0;
  let sessions = 0;
  let gradeSum = 0;
  let activeMembers = 0;
  for (const member of members) {
    const stats = memberWindowStats(member, window, todayKey);
    totalMinutes += stats.minutes;
    sessions += stats.sessions;
    gradeSum += stats.averageGradeScore * stats.sessions;
    if (stats.minutes > 0) activeMembers += 1;
  }
  const averageGradeScore = sessions > 0 ? Math.round(gradeSum / sessions) : 0;
  return {
    totalMinutes,
    averageGrade: sessions > 0 ? focusGrade(averageGradeScore) : "—",
    averageGradeScore,
    activeMembers,
    memberCount: members.length,
  };
}

export function consistencyGrid(
  members: readonly LeaderboardEntry[],
  todayKey: string,
): ConsistencyRow[] {
  const days = windowKeys("7D", todayKey);
  return members.map((member) => ({
    username: member.username,
    isSelf: member.isSelf,
    streak: member.streak,
    days: days.map((key) => {
      const minutes = bucket(member.dailyRollup, key)?.minutes ?? 0;
      return { key, studied: minutes > 0, minutes };
    }),
  }));
}

export function squadTrendPoints(
  members: readonly LeaderboardEntry[],
  window: SquadWindow,
  todayKey: string,
  username?: string | null,
): SquadTrendPoint[] {
  const selected = username
    ? members.filter((member) => member.username === username)
    : members;
  return windowKeys(window, todayKey).map((key) => {
    let minutes = 0;
    let sessions = 0;
    let gradeSum = 0;
    for (const member of selected) {
      const dayBucket = bucket(member.dailyRollup, key);
      if (!dayBucket) continue;
      minutes += dayBucket.minutes;
      sessions += dayBucket.sessions;
      gradeSum += dayBucket.gradeSum;
    }
    const gradeScore = sessions > 0 ? Math.round(gradeSum / sessions) : null;
    return {
      key,
      minutes,
      gradeScore,
      grade: gradeScore === null ? null : focusGrade(gradeScore),
      sessionCount: sessions,
    };
  });
}

export function squadTrendDaysWithData(points: readonly SquadTrendPoint[]): number {
  return points.filter((point) => point.sessionCount > 0).length;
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

export function squadSubjectShares(
  members: readonly Pick<LeaderboardEntry, "subjectMinutes">[],
): { shares: SubjectShare[]; totalMinutes: number } {
  const totals = new Map<string, number>();
  for (const member of members) {
    for (const [subject, minutes] of Object.entries(member.subjectMinutes)) {
      totals.set(subject, (totals.get(subject) ?? 0) + Math.max(0, minutes));
    }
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
  todayKey: string,
): Array<LeaderboardEntry & { rank: number; windowMinutes: number; averageGrade: string }> {
  return [...members]
    .map((member) => {
      const stats = memberWindowStats(member, window, todayKey);
      return { ...member, windowMinutes: stats.minutes, averageGrade: stats.averageGrade };
    })
    .sort((left, right) => {
      if (right.windowMinutes !== left.windowMinutes) return right.windowMinutes - left.windowMinutes;
      if (right.todayMinutes !== left.todayMinutes) return right.todayMinutes - left.todayMinutes;
      return String(left.username ?? "").localeCompare(String(right.username ?? ""));
    })
    .map((row, index) => ({ ...row, rank: index + 1 }));
}
