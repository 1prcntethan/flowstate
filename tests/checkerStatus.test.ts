import { describe, expect, it } from "vitest";
import {
  captureDotKind,
  checkSummary,
  fallbackAccuracyCopy,
  normalizeStage,
  reducedAccuracyCopy,
} from "../src/checkerStatus";

describe("checker status copy", () => {
  it("names the stage and the label, and a smoothed label on its own", () => {
    expect(checkSummary("on_task", "embedding", false)).toBe("On task · Embedding");
    expect(checkSummary("off_task", "head", false)).toBe("Off task · Head");
    expect(checkSummary("on_task", "cache", false)).toBe("On task · Cached");
    expect(checkSummary("ambiguous", "degraded", false)).toBe("Ambiguous · Reduced");
    expect(checkSummary("on_task", "degraded", true)).toBe("On task · Smoothed");
  });

  it("maps a missing stage from the source and keeps an explicit cache", () => {
    expect(normalizeStage(undefined, "embedding")).toBe("embedding");
    expect(normalizeStage(undefined, "head")).toBe("head");
    expect(normalizeStage(undefined, "fallback")).toBe("degraded");
    expect(normalizeStage("cache", "embedding")).toBe("cache");
    expect(normalizeStage("page text", "embedding")).toBe("embedding");
  });

  it("explains a missing model, a bad hash, and a fallback check", () => {
    expect(reducedAccuracyCopy("missing")).toMatch(/missing/);
    expect(reducedAccuracyCopy("checksum")).toMatch(/hash/);
    expect(reducedAccuracyCopy("ready")).toBeNull();
    expect(reducedAccuracyCopy("unknown")).toBeNull();
    expect(fallbackAccuracyCopy()).toMatch(/fallback/);
    expect(fallbackAccuracyCopy()).not.toMatch(/screen/i);
  });

  it("picks an amber dot for an ambiguous capture", () => {
    expect(captureDotKind("on_task")).toBe("on");
    expect(captureDotKind("off_task")).toBe("off");
    expect(captureDotKind("ambiguous")).toBe("ambiguous");
  });
});