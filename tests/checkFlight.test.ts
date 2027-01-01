import { describe, expect, it } from "vitest";
import { createSingleFlight, isSidecarUnavailable, isSkipped } from "../src/checkFlight";
import { CLASSIFY_TIMEOUT_MS, SESSION_TIMEOUT_MS } from "../src/scoring";

describe("single-flight checks", () => {
  it("runs one check and skips a second until the first finishes", async () => {
    const flight = createSingleFlight();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = flight(async () => {
      await gate;
      return "done";
    });
    const second = await flight(async () => "other");
    expect(isSkipped(second)).toBe(true);
    release();
    await expect(first).resolves.toBe("done");
    await expect(flight(async () => "next")).resolves.toBe("next");
  });

  it("treats a down sidecar as unavailable and not as a check", () => {
    expect(isSidecarUnavailable({ unavailable: true })).toBe(true);
    expect(isSidecarUnavailable({ skipped: true })).toBe(false);
    expect(isSidecarUnavailable({ label: "ambiguous" })).toBe(false);
  });

  it("keeps the classify timeout longer than one OCR cap", () => {
    expect(CLASSIFY_TIMEOUT_MS).toBeGreaterThan(8_000);
    expect(SESSION_TIMEOUT_MS).toBeGreaterThan(0);
    expect(CLASSIFY_TIMEOUT_MS).toBeLessThan(60_000);
  });
});