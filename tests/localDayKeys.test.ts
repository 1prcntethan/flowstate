import { describe, expect, it } from "vitest";
import { isoWeekKey, localDayKey, todaySessionBounds } from "../src/localDay";

describe("local period keys", () => {
  it("formats a local day and ISO week", () => {
    const date = new Date(2026, 11, 20, 15, 0, 0);
    expect(localDayKey(date)).toBe("2026-12-20");
    expect(isoWeekKey(date)).toBe("2026-W51");
    expect(isoWeekKey(new Date(2026, 0, 1))).toBe("2026-W01");
  });

  it("returns local midnight bounds as ISO timestamps", () => {
    const bounds = todaySessionBounds(new Date(2026, 11, 20, 15, 4, 0));
    expect(bounds.todayStart).toBe(new Date(2026, 11, 20, 0, 0, 0, 0).toISOString());
    expect(bounds.todayEnd).toBe(new Date(2026, 11, 21, 0, 0, 0, 0).toISOString());
  });
});
