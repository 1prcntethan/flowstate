import { describe, expect, it } from "vitest";
import {
  applySessionRollups,
  emptyRollups,
  pruneDailyRollup,
  publicRollups,
  readDailyRollup,
  readRecentSubjects,
  subjectMinutesFromDaily,
} from "../src/rollups";

describe("14-day rollups", () => {
  it("aggregates same-day minutes, sessions, and focus sums", () => {
    const first = applySessionRollups(emptyRollups(), {
      todayKey: "2026-12-19",
      durationMinutes: 30,
      onTaskPercent: 90,
      subject: "Calculus",
    });
    const second = applySessionRollups(first, {
      todayKey: "2026-12-19",
      durationMinutes: 15,
      onTaskPercent: 80,
      subject: "History",
    });
    expect(second.dailyRollup["2026-12-19"]).toEqual({
      minutes: 45,
      sessions: 2,
      focusSum: 170,
      gradeSum: 170,
    });
    expect(second.recentSubjects).toEqual(["History", "Calculus"]);
    expect(second.subjectDaily["2026-12-19"]).toEqual({ Calculus: 30, History: 15 });
  });

  it("prunes buckets older than 14 days on write", () => {
    const seeded = applySessionRollups(
      {
        dailyRollup: {
          "2026-12-05": { minutes: 40, sessions: 1, focusSum: 70, gradeSum: 70 },
          "2026-12-06": { minutes: 20, sessions: 1, focusSum: 80, gradeSum: 80 },
        },
        recentSubjects: ["Old"],
        subjectDaily: {
          "2026-12-05": { Old: 40 },
          "2026-12-06": { Keep: 20 },
        },
      },
      {
        todayKey: "2026-12-19",
        durationMinutes: 10,
        onTaskPercent: 88,
        subject: "Physics",
      },
    );
    expect(seeded.dailyRollup["2026-12-05"]).toBeUndefined();
    expect(seeded.dailyRollup["2026-12-06"]?.minutes).toBe(20);
    expect(seeded.dailyRollup["2026-12-19"]?.minutes).toBe(10);
    expect(seeded.subjectDaily["2026-12-05"]).toBeUndefined();
    expect(seeded.subjectDaily["2026-12-06"]).toEqual({ Keep: 20 });
  });

  it("defaults missing rollup maps to empty objects", () => {
    expect(readDailyRollup(undefined)).toEqual({});
    expect(readRecentSubjects(null)).toEqual([]);
    expect(publicRollups(emptyRollups(), "2026-12-19")).toEqual({
      dailyRollup: {},
      recentSubjects: [],
      subjectMinutes: {},
    });
  });

  it("caps recent subjects at 5 unique labels and subject minutes at 20", () => {
    let state = emptyRollups();
    for (const subject of ["A", "B", "C", "D", "E", "F", "A"]) {
      state = applySessionRollups(state, {
        todayKey: "2026-12-19",
        durationMinutes: 5,
        onTaskPercent: 90,
        subject,
      });
    }
    expect(state.recentSubjects).toEqual(["A", "F", "E", "D", "C"]);

    const many: Record<string, number> = {};
    for (let index = 0; index < 24; index += 1) {
      many[`Subject ${String(index).padStart(2, "0")}`] = 24 - index;
    }
    const capped = subjectMinutesFromDaily({ "2026-12-19": many }, "2026-12-19");
    expect(Object.keys(capped)).toHaveLength(20);
    expect(capped["Subject 00"]).toBe(24);
    expect(capped["Subject 23"]).toBeUndefined();
  });

  it("prunes a stored map relative to the requested todayKey", () => {
    const pruned = pruneDailyRollup(
      {
        "2026-12-01": { minutes: 10, sessions: 1, focusSum: 50, gradeSum: 50 },
        "2026-12-10": { minutes: 20, sessions: 1, focusSum: 60, gradeSum: 60 },
      },
      "2026-12-19",
    );
    expect(pruned["2026-12-01"]).toBeUndefined();
    expect(pruned["2026-12-10"]?.minutes).toBe(20);
  });
});
