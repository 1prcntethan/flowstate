import { describe, expect, it } from "vitest";
import type { HistorySession } from "../src/history";
import {
  buildDailyTrend,
  canPageHistoryWindow,
  filterSessionsByWindow,
  historyFetchSpan,
  subjectShares,
  summarizeAnalytics,
  trendDaysWithData,
  weightedAverageFocus,
} from "../src/historyAnalytics";

const now = new Date(2026, 11, 21, 15, 0, 0);

function session(
  day: string,
  minutes: number,
  focus: number,
  subjects: string[],
  hour = 12,
): HistorySession {
  return {
    sessionId: `SESSION#${day}T${String(hour).padStart(2, "0")}:00:00.000Z`,
    todayKey: day,
    subjects,
    durationMinutes: minutes,
    focusScore: focus,
    pointsEarned: 10,
  };
}

const sessions: HistorySession[] = [
  session("2026-12-21", 60, 94, ["Calculus"]),
  session("2026-12-20", 30, 80, ["History"]),
  session("2026-12-16", 40, 88, ["Calculus", "Physics"]),
  session("2026-12-01", 50, 70, []),
  session("2026-11-10", 20, 90, ["History"]),
];

describe("history windows", () => {
  it("keeps the last 7 and 30 local days, and everything for All", () => {
    expect(filterSessionsByWindow(sessions, "7D", now).map((row) => row.todayKey)).toEqual([
      "2026-12-21",
      "2026-12-20",
      "2026-12-16",
    ]);
    expect(filterSessionsByWindow(sessions, "30D", now).map((row) => row.todayKey)).toEqual([
      "2026-12-21",
      "2026-12-20",
      "2026-12-16",
      "2026-12-01",
    ]);
    expect(filterSessionsByWindow(sessions, "All", now)).toHaveLength(5);
  });

  it("pages 7D and 30D windows backward from today", () => {
    expect(historyFetchSpan("7D", now, 1)).toEqual({ startKey: "2026-12-08", endKey: "2026-12-14" });
    expect(filterSessionsByWindow(sessions, "7D", now, 1).map((row) => row.todayKey)).toEqual([]);
    expect(historyFetchSpan("30D", now, 1)).toEqual({ startKey: "2026-10-23", endKey: "2026-11-21" });
    expect(filterSessionsByWindow(sessions, "30D", now, 1).map((row) => row.todayKey)).toEqual(["2026-11-10"]);
    expect(canPageHistoryWindow("7D", now, 0)).toEqual({ prev: true, next: false });
    expect(canPageHistoryWindow("All", now, 0)).toEqual({ prev: false, next: false });
  });
});

describe("history summary math", () => {
  it("uses duration-weighted average focus and the matching letter grade", () => {
    const windowed = filterSessionsByWindow(sessions, "7D", now);
    expect(weightedAverageFocus(windowed)).toBe(89);
    expect(summarizeAnalytics(windowed, sessions, now)).toEqual({
      totalMinutes: 130,
      averageFocus: 89,
      averageGrade: "B+",
      averageGradeScore: 89,
      streak: 2,
      sessionCount: 3,
      coinsEarned: 30,
    });
  });

  it("weights study time across the window and ignores empty or zero-length days", () => {
    const withGap = [
      session("2026-12-21", 60, 94, ["Calculus"]),
      session("2026-12-20", 0, 10, ["History"]),
      session("2026-12-16", 40, 88, ["Physics"]),
    ];
    expect(weightedAverageFocus(withGap)).toBe(92);
    expect(summarizeAnalytics(withGap, withGap, now).averageGrade).toBe("A-");
    const trend = buildDailyTrend(withGap, "7D", now);
    expect(trend.find((point) => point.key === "2026-12-20")).toMatchObject({
      minutes: 0,
      focus: null,
      sessionCount: 1,
    });
    expect(trend.find((point) => point.key === "2026-12-18")?.focus).toBeNull();
  });

  it("returns zeros when the window is empty", () => {
    expect(summarizeAnalytics([], sessions, now)).toMatchObject({
      totalMinutes: 0,
      averageFocus: 0,
      averageGrade: "—",
      sessionCount: 0,
      streak: 2,
      coinsEarned: 0,
    });
  });
});

describe("daily trend buckets", () => {
  it("fills every day in the 7D window and counts study days", () => {
    const trend = buildDailyTrend(sessions, "7D", now);
    const previous = buildDailyTrend(sessions, "7D", now, 1);
    expect(previous[0]?.key).toBe("2026-12-08");
    expect(previous[6]?.key).toBe("2026-12-14");
    expect(trend).toHaveLength(7);
    expect(trend[0]?.key).toBe("2026-12-15");
    expect(trend[6]?.key).toBe("2026-12-21");
    expect(trend.find((point) => point.key === "2026-12-21")).toMatchObject({
      minutes: 60,
      focus: 94,
      grade: "A",
      sessionCount: 1,
      coins: 10,
    });
    expect(trend.find((point) => point.key === "2026-12-18")).toMatchObject({
      minutes: 0,
      focus: null,
      sessionCount: 0,
      coins: 0,
    });
    expect(trendDaysWithData(trend)).toBe(3);
  });
});

describe("subject donut shares", () => {
  it("splits multi-subject sessions and labels empty subjects Untagged", () => {
    const shares = subjectShares(filterSessionsByWindow(sessions, "30D", now));
    expect(shares).toEqual([
      { subject: "Calculus", minutes: 80, share: 80 / 180 },
      { subject: "Untagged", minutes: 50, share: 50 / 180 },
      { subject: "History", minutes: 30, share: 30 / 180 },
      { subject: "Physics", minutes: 20, share: 20 / 180 },
    ]);
  });
});
