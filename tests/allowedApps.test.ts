import { describe, expect, it } from "vitest";
import { addAllowedApp, normalizeAllowedApps } from "../src/allowedApps";

describe("allowed apps list", () => {
  it("trims, drops short items, dedupes, and caps the list", () => {
    expect(
      normalizeAllowedApps([
        "  Discord ",
        "discord",
        "a",
        "Notion",
        "x".repeat(80),
        12,
      ]),
    ).toEqual(["Discord", "Notion"]);
    const full = Array.from({ length: 20 }, (_, index) => `App${index}`);
    const extra = addAllowedApp(full, "Spotify");
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.reason).toBe("full");
  });

  it("rejects an empty or duplicate entry", () => {
    expect(addAllowedApp(["Spotify"], "   ").ok).toBe(false);
    const again = addAllowedApp(["Spotify"], "spotify");
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe("duplicate");
    const added = addAllowedApp(["Spotify"], "notion.so");
    expect(added.ok).toBe(true);
    if (added.ok) expect(added.apps).toEqual(["Spotify", "notion.so"]);
  });
});
