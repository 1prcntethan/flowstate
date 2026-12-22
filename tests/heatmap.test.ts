import { describe, expect, it } from "vitest";
import {
  bucketSessionsByDay,
  buildMonthHeatmap,
  heatmapIntensity,
  heatmapTooltip,
  sessionStudyDay,
  studyDaysFromSessions,
} from "../src/heatmap";
import { streakFromLocalDays } from "../src/localDay";

describe("live streak from sessions", () => {
  const today = new Date(2026, 11, 20, 15, 0, 0);

  it("counts consecutive local study days ending today", () => {
    const sessions = [
      { sessionId: "SESSION#2026-12-18T15:00:00.000Z", todayKey: "2026-12-18", durationMinutes: 25 },
      { sessionId: "SESSION#2026-12-19T15:00:00.000Z", todayKey: "2026-12-19", durationMinutes: 40 },
      { sessionId: "SESSION#2026-12-20T15:00:00.000Z", todayKey: "2026-12-20", durationMinutes: 30 },
    ];
    expect(streakFromLocalDays(studyDaysFromSessions(sessions), today)).toBe(3);
  });

  it("keeps yesterday's streak until the local day ends", () => {
    const sessions = [
      { todayKey: "2026-12-18", durationMinutes: 25 },
      { todayKey: "2026-12-19", durationMinutes: 40 },
    ];
    expect(streakFromLocalDays(studyDaysFromSessions(sessions), today)).toBe(2);
  });

  it("returns 0 when the newest study day is older than yesterday", () => {
    expect(streakFromLocalDays(studyDaysFromSessions([{ todayKey: "2026-12-17" }]), today)).toBe(0);
    expect(streakFromLocalDays(studyDaysFromSessions([]), today)).toBe(0);
  });

  it("reads the local day from todayKey, then from the session id", () => {
    expect(sessionStudyDay({ todayKey: "2026-12-20" })).toBe("2026-12-20");
    const fromId = sessionStudyDay({ sessionId: "SESSION#2026-12-20T18:00:00.000Z" });
    expect(fromId).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sessionStudyDay({ sessionId: "nope" })).toBeNull();
  });
});

describe("monthly heatmap buckets", () => {
  const now = new Date(2026, 11, 20, 12, 0, 0);

  it("sums minutes and session counts per local day", () => {
    const buckets = bucketSessionsByDay([
      { todayKey: "2026-12-20", durationMinutes: 25 },
      { todayKey: "2026-12-20", durationMinutes: 35 },
      { todayKey: "2026-12-18", durationMinutes: 50 },
      { todayKey: "bad", durationMinutes: 10 },
    ]);
    expect(buckets.get("2026-12-20")).toEqual({ minutes: 60, sessionCount: 2 });
    expect(buckets.get("2026-12-18")).toEqual({ minutes: 50, sessionCount: 1 });
    expect(buckets.has("bad")).toBe(false);
  });

  it("maps minutes onto a 0-4 intensity scale", () => {
    expect(heatmapIntensity(0, 80)).toBe(0);
    expect(heatmapIntensity(20, 80)).toBe(1);
    expect(heatmapIntensity(40, 80)).toBe(2);
    expect(heatmapIntensity(60, 80)).toBe(3);
    expect(heatmapIntensity(80, 80)).toBe(4);
  });

  it("builds a Sunday-start current-month grid with pad cells", () => {
    const heatmap = buildMonthHeatmap(
      [
        { todayKey: "2026-12-20", durationMinutes: 40 },
        { todayKey: "2026-12-20", durationMinutes: 40 },
        { todayKey: "2026-12-02", durationMinutes: 20 },
        { todayKey: "2026-11-30", durationMinutes: 90 },
      ],
      now,
    );
    expect(heatmap.label).toBe("December 2026");
    expect(heatmap.weeks.every((week) => week.length === 7)).toBe(true);
    expect(heatmap.weeks[0]?.[0]?.inMonth).toBe(false);
    expect(heatmap.weeks[0]?.[2]).toMatchObject({ key: "2026-12-01", day: 1, inMonth: true });
    const today = heatmap.weeks.flat().find((day) => day.key === "2026-12-20");
    expect(today).toMatchObject({ minutes: 80, sessionCount: 2, intensity: 4 });
    const second = heatmap.weeks.flat().find((day) => day.key === "2026-12-02");
    expect(second).toMatchObject({ minutes: 20, sessionCount: 1, intensity: 1 });
    expect(heatmap.peakMinutes).toBe(80);
    expect(today && heatmapTooltip(today)).toBe("2026-12-20 · 80m · 2 sessions");
  });
});
