import { describe, expect, it } from "vitest";
import {
  bucketSessionsByDay,
  buildYearHeatmap,
  focusIntensity,
  heatmapTooltip,
  rollingYearStart,
  sessionFocusScore,
  sessionStudyDay,
  studyDaysFromSessions,
  type HeatmapDay,
} from "../src/heatmap";
import { streakFromLocalDays } from "../src/localDay";

function daysInRange(now: Date): HeatmapDay[] {
  return buildYearHeatmap([], now)
    .weeks.flat()
    .filter((day) => day.inRange);
}

function findDay(sessions: Parameters<typeof buildYearHeatmap>[0], now: Date, key: string): HeatmapDay {
  const day = buildYearHeatmap(sessions, now)
    .weeks.flat()
    .find((cell) => cell.key === key);
  if (!day) throw new Error(`missing day ${key}`);
  return day;
}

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

describe("daily buckets", () => {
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
});

describe("rolling year window", () => {
  it("spans from the same date one year ago through today", () => {
    const heatmap = buildYearHeatmap([], new Date(2026, 11, 21, 9, 0, 0));
    expect(heatmap.startKey).toBe("2025-12-21");
    expect(heatmap.endKey).toBe("2026-12-21");
    expect(heatmap.label).toBe("Dec 21, 2025 – Dec 21, 2026");
    const days = daysInRange(new Date(2026, 11, 21, 9, 0, 0));
    expect(days).toHaveLength(366);
    expect(days[0]?.key).toBe("2025-12-21");
    expect(days[days.length - 1]?.key).toBe("2026-12-21");
  });

  it("includes Feb 29 when the window crosses a leap day", () => {
    // Mar 1 2023 to Mar 1 2024 includes Feb 29 2024.
    const days = daysInRange(new Date(2024, 2, 1, 12, 0, 0));
    expect(days[0]?.key).toBe("2023-03-01");
    expect(days.some((day) => day.key === "2024-02-29")).toBe(true);
    expect(days).toHaveLength(367);
  });

  it("maps Feb 29 back to Feb 28 when the previous year is not a leap year", () => {
    expect(rollingYearStart(new Date(2024, 1, 29))).toEqual(new Date(2023, 1, 28));
    const heatmap = buildYearHeatmap([], new Date(2024, 1, 29, 12, 0, 0));
    expect(heatmap.startKey).toBe("2023-02-28");
    expect(heatmap.endKey).toBe("2024-02-29");
  });

  it("lays days out in Sunday-start week columns of 7", () => {
    const heatmap = buildYearHeatmap([], new Date(2026, 11, 21, 9, 0, 0));
    expect(heatmap.weeks.every((week) => week.length === 7)).toBe(true);
    // 2025-12-21 is a Sunday, so the first column starts on the first day.
    expect(heatmap.weeks[0]?.[0]).toMatchObject({ key: "2025-12-21", inRange: true });
    // 2026-12-21 is a Monday, so the last column is padded after it.
    const lastWeek = heatmap.weeks[heatmap.weeks.length - 1] ?? [];
    expect(lastWeek[1]).toMatchObject({ key: "2026-12-21", inRange: true });
    expect(lastWeek.slice(2).every((day) => !day.inRange)).toBe(true);
    expect(heatmap.weeks.length).toBe(53);
  });

  it("pads the first column when the start day is not a Sunday", () => {
    // 2025-12-22 is a Monday.
    const heatmap = buildYearHeatmap([], new Date(2026, 11, 22, 9, 0, 0));
    expect(heatmap.weeks[0]?.[0]?.inRange).toBe(false);
    expect(heatmap.weeks[0]?.[1]).toMatchObject({ key: "2025-12-22", inRange: true });
  });

  it("labels months along the columns", () => {
    const heatmap = buildYearHeatmap([], new Date(2026, 11, 21, 9, 0, 0));
    expect(heatmap.monthLabels[0]).toEqual({ column: 0, label: "Dec" });
    expect(heatmap.monthLabels.map((item) => item.label)).not.toContain("Jan");
    expect(heatmap.monthLabels[heatmap.monthLabels.length - 1]?.label).toBe("Dec");
    for (let index = 1; index < heatmap.monthLabels.length; index += 1) {
      const previous = heatmap.monthLabels[index - 1];
      const current = heatmap.monthLabels[index];
      expect(previous && current && current.column - previous.column).toBeGreaterThanOrEqual(3);
    }
  });

  it("ignores sessions outside the rolling year", () => {
    const now = new Date(2026, 11, 21, 9, 0, 0);
    const heatmap = buildYearHeatmap(
      [
        { todayKey: "2025-12-20", durationMinutes: 30, focusScore: 95 },
        { todayKey: "2026-12-22", durationMinutes: 30, focusScore: 95 },
      ],
      now,
    );
    expect(heatmap.weeks.flat().some((day) => day.sessionCount > 0)).toBe(false);
  });
});

describe("daily average focus", () => {
  const now = new Date(2026, 11, 21, 9, 0, 0);

  it("weights each session's focus by its duration", () => {
    // (90 * 30 + 60 * 90) / 120 = 67.5 -> 68
    const day = findDay(
      [
        { todayKey: "2026-12-21", durationMinutes: 30, focusScore: 90 },
        { todayKey: "2026-12-21", durationMinutes: 90, focusScore: 60 },
      ],
      now,
      "2026-12-21",
    );
    expect(day).toMatchObject({ focusScore: 68, minutes: 120, sessionCount: 2, intensity: 2 });
  });

  it("falls back to a plain average when scored sessions have 0 minutes", () => {
    const day = findDay(
      [
        { todayKey: "2026-12-20", durationMinutes: 0, focusScore: 80 },
        { todayKey: "2026-12-20", durationMinutes: 0, focusScore: 90 },
      ],
      now,
      "2026-12-20",
    );
    expect(day.focusScore).toBe(85);
    expect(day.intensity).toBe(3);
  });

  it("leaves out NO DATA and legacy zero-check sessions", () => {
    const day = findDay(
      [
        { todayKey: "2026-12-19", durationMinutes: 25, focusScore: 70 },
        { todayKey: "2026-12-19", durationMinutes: 50, focusScore: 100, noData: true },
        { todayKey: "2026-12-19", durationMinutes: 50, focusScore: null },
        { todayKey: "2026-12-19", durationMinutes: 50, focusScore: 100, totalCaptures: 0 },
      ],
      now,
      "2026-12-19",
    );
    expect(day).toMatchObject({ focusScore: 70, minutes: 175, sessionCount: 4, intensity: 2 });
  });

  it("shows no focus score when a day's sessions were all unscored", () => {
    const day = findDay(
      [{ todayKey: "2026-12-18", durationMinutes: 40, focusScore: 100, totalCaptures: 0 }],
      now,
      "2026-12-18",
    );
    expect(day.focusScore).toBeNull();
    expect(day.intensity).toBe(0);
    expect(heatmapTooltip(day)).toBe("2026-12-18 · no focus data · 40m · 1 session");
  });

  it("uses fixed 0-100 focus bands", () => {
    expect(focusIntensity(null)).toBe(0);
    expect(focusIntensity(0)).toBe(1);
    expect(focusIntensity(59)).toBe(1);
    expect(focusIntensity(60)).toBe(2);
    expect(focusIntensity(74)).toBe(2);
    expect(focusIntensity(75)).toBe(3);
    expect(focusIntensity(89)).toBe(3);
    expect(focusIntensity(90)).toBe(4);
    expect(focusIntensity(100)).toBe(4);
  });

  it("treats a missing focus score as unscored", () => {
    expect(sessionFocusScore({ durationMinutes: 10 })).toBeNull();
    expect(sessionFocusScore({ focusScore: 84 })).toBe(84);
    expect(sessionFocusScore({ focusScore: 84, totalCaptures: 12 })).toBe(84);
  });

  it("buckets by the stored local day key, not the UTC date", () => {
    // 2026-12-21T06:30Z is still Dec 20 in US Pacific time; todayKey wins.
    const sessions = [
      { sessionId: "SESSION#2026-12-21T06:30:00.000Z", todayKey: "2026-12-20", durationMinutes: 45, focusScore: 92 },
    ];
    const day = findDay(sessions, now, "2026-12-20");
    expect(day).toMatchObject({ focusScore: 92, sessionCount: 1, intensity: 4 });
    expect(findDay(sessions, now, "2026-12-21").sessionCount).toBe(0);
  });

  it("formats the tooltip with focus, study time, and sessions", () => {
    const day = findDay(
      [
        { todayKey: "2026-12-21", durationMinutes: 60, focusScore: 80 },
        { todayKey: "2026-12-21", durationMinutes: 35, focusScore: 91 },
        { todayKey: "2026-12-21", durationMinutes: 0, focusScore: 84 },
      ],
      now,
      "2026-12-21",
    );
    expect(heatmapTooltip(day)).toBe("2026-12-21 · 84% focus · 1h 35m · 3 sessions");
    expect(heatmapTooltip(findDay([], now, "2026-12-10"))).toBe("2026-12-10 · no sessions");
  });
});