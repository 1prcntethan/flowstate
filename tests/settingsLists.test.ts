import { describe, expect, it } from "vitest";
import { addAllowedApp, allowedIssueMessage, normalizeAllowedApps } from "../src/allowedApps";
import { addSubject, listIssueMessage, normalizeSubjects } from "../src/todos";

describe("settings subject and allowed-app helpers", () => {
  it("normalizes subjects by trimming, dropping empties, and capping at 10", () => {
    expect(normalizeSubjects(["  Math ", "", "Math", 12, "Physics"])).toEqual(["Math", "Physics"]);
    const many = Array.from({ length: 12 }, (_, index) => `Subject ${index}`);
    expect(normalizeSubjects(many)).toHaveLength(10);
  });

  it("reports empty and duplicate subject adds", () => {
    expect(addSubject(["Math"], "  ")).toEqual({ ok: false, reason: "empty" });
    expect(listIssueMessage("empty", "subject")).toBe("Enter a subject name.");
    expect(addSubject(["Math"], "Math")).toEqual({ ok: false, reason: "duplicate" });
    expect(listIssueMessage("duplicate", "subject")).toBe("That subject is already saved.");
  });

  it("normalizes allowed apps and reports empty or duplicate adds", () => {
    expect(normalizeAllowedApps([" Discord ", "discord", "x", "notion.so"])).toEqual(["Discord", "notion.so"]);
    expect(addAllowedApp(["Discord"], "   ")).toEqual({ ok: false, reason: "empty" });
    expect(allowedIssueMessage("empty")).toBe("Enter an app name or a site.");
    expect(addAllowedApp(["Discord"], "discord")).toEqual({ ok: false, reason: "duplicate" });
    expect(allowedIssueMessage("duplicate")).toBe("That app or site is already on the list.");
  });
});
