import { describe, expect, it } from "vitest";
import type { LeaderboardEntry } from "../src/leaderboard";
import {
  canPageSquadWindow,
  consistencyGrid,
  memberWindowStats,
  rankSquadMembers,
  shiftedWindowEnd,
  squadSubjectShares,
  squadSummary,
  squadTrendDaysWithData,
  squadMemberTrendSeries,
  squadSeriesDaysWithData,
  squadTrendPoints,
  squadTrendTooltip,
  windowKeys,
} from "../src/squadAnalytics";

const today = "2026-12-19";

function member(partial: Partial<LeaderboardEntry> & Pick<LeaderboardEntry, "username">): LeaderboardEntry {
  return {
    todayMinutes: 0,
    weekMinutes: 0,
    streak: 0,
    studiedToday: false,
    lastStudiedAt: null,
    isSelf: false,
    dailyRollup: {},
    recentSubjects: [],
    subjectMinutes: {},
    subjectDaily: {},
    avatarUrl: null,
    ...partial,
  };
}

const maya = member({
  username: "maya",
  streak: 3,
  todayMinutes: 40,
  studiedToday: true,
  dailyRollup: {
    "2026-12-17": { minutes: 20, sessions: 1, focusSum: 80, gradeSum: 80 },
    "2026-12-18": { minutes: 30, sessions: 1, focusSum: 90, gradeSum: 90 },
    "2026-12-19": { minutes: 40, sessions: 2, focusSum: 180, gradeSum: 180 },
  },
  recentSubjects: ["Biology", "History"],
  subjectMinutes: { Biology: 50, History: 40 },
});

const ethan = member({
  username: "ethan",
  isSelf: true,
  streak: 1,
  todayMinutes: 25,
  studiedToday: true,
  dailyRollup: {
    "2026-12-19": { minutes: 25, sessions: 1, focusSum: 84, gradeSum: 84 },
  },
  recentSubjects: ["Calculus"],
  subjectMinutes: { Calculus: 25 },
});

describe("squad window helpers", () => {
  it("builds 7-day and 30-day keys ending on today", () => {
    expect(windowKeys("7D", today)).toEqual([
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
    ]);
    expect(windowKeys("30D", today)).toHaveLength(30);
    expect(windowKeys("30D", today)[0]).toBe("2026-11-20");
    expect(shiftedWindowEnd("7D", today, 1)).toBe("2026-12-12");
    expect(windowKeys("7D", shiftedWindowEnd("7D", today, 1))[0]).toBe("2026-12-06");
    expect(canPageSquadWindow("7D", today, 0)).toEqual({ prev: true, next: false });
  });

  it("summarizes squad hours, grade, and active members", () => {
    const summary = squadSummary([maya, ethan], "7D", today);
    expect(summary.totalMinutes).toBe(115);
    expect(summary.activeMembers).toBe(2);
    expect(summary.memberCount).toBe(2);
    expect(summary.averageGrade).toBe("B+");
    expect(memberWindowStats(ethan, "7D", today).averageGrade).toBe("B");
  });

  it("weights average grade by study minutes and skips days with no study time", () => {
    const mixed = member({
      username: "riley",
      dailyRollup: {
        "2026-12-17": { minutes: 0, sessions: 1, focusSum: 10, gradeSum: 10 },
        "2026-12-18": { minutes: 30, sessions: 1, focusSum: 90, gradeSum: 90 },
        "2026-12-19": { minutes: 10, sessions: 1, focusSum: 70, gradeSum: 70 },
      },
    });
    const stats = memberWindowStats(mixed, "7D", today);
    expect(stats.averageGradeScore).toBe(85);
    expect(stats.averageGrade).toBe("B");
    expect(stats.gradedMinutes).toBe(40);
  });

  it("builds a 7-day consistency grid with studied cells", () => {
    const grid = consistencyGrid([maya, ethan], today);
    expect(grid).toHaveLength(2);
    expect(grid[0].days).toHaveLength(7);
    expect(grid[0].days.filter((day) => day.studied).map((day) => day.key)).toEqual([
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
    ]);
    expect(grid[1].days[6]).toMatchObject({ key: today, studied: true, minutes: 25 });
  });

  it("builds squad and member trend points with tooltips", () => {
    const squad = squadTrendPoints([maya, ethan], "7D", today);
    expect(squad).toHaveLength(7);
    expect(squad[6]).toMatchObject({ key: today, minutes: 65, sessionCount: 3 });
    expect(squadTrendDaysWithData(squad)).toBe(3);
    expect(squadTrendTooltip(squad[6], "hours")).toBe("2026-12-19 · 65m");
    expect(squadTrendTooltip(squad[0], "grade")).toBe("2026-12-13 · no sessions");

    const onlyMaya = squadTrendPoints([maya, ethan], "7D", today, "maya");
    expect(onlyMaya[6].minutes).toBe(40);

    const series = squadMemberTrendSeries([maya, ethan], "7D", today);
    expect(series.map((row) => row.label)).toEqual(["@maya", "You"]);
    expect(series[0]?.points[6]?.minutes).toBe(40);
    expect(squadSeriesDaysWithData(series)).toBe(3);
  });

  it("counts a single study day and fills today from todayMinutes when the rollup is missing", () => {
    const onlyToday = member({
      username: "ethan",
      isSelf: true,
      streak: 1,
      todayMinutes: 25,
      studiedToday: true,
      dailyRollup: {},
    });
    const points = squadTrendPoints([onlyToday], "7D", today);
    expect(points[6]).toMatchObject({ key: today, minutes: 25, sessionCount: 0, gradeScore: null });
    expect(squadTrendDaysWithData(points)).toBe(1);
    expect(memberWindowStats(onlyToday, "7D", today).averageGrade).toBe("—");
    expect(consistencyGrid([onlyToday], today)[0].days[6]).toMatchObject({
      key: today,
      studied: true,
      minutes: 25,
    });
    expect(consistencyGrid([onlyToday], today)[0].streak).toBe(1);
  });

  it("combines subject minutes into donut shares and ranks by window hours", () => {
    const mix = squadSubjectShares([maya, ethan]);
    expect(mix.totalMinutes).toBe(115);
    expect(mix.shares.map((share) => share.subject)).toEqual(["Biology", "History", "Calculus"]);
    const windowed = squadSubjectShares(
      [
        { ...maya, subjectDaily: { "2026-12-19": { Biology: 40 }, "2026-12-01": { History: 40 } } },
        { ...ethan, subjectDaily: { "2026-12-19": { Calculus: 25 } } },
      ],
      windowKeys("7D", today),
    );
    expect(windowed.totalMinutes).toBe(65);
    expect(windowed.shares.map((share) => share.subject)).toEqual(["Biology", "Calculus"]);
    expect(rankSquadMembers([ethan, maya], "7D", today).map((row) => [row.rank, row.username])).toEqual([
      [1, "maya"],
      [2, "ethan"],
    ]);
  });
});
