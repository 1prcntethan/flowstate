export const ALLOWED_MAX = 20;
export const ALLOWED_ITEM_MAX = 60;
export const ALLOWED_ITEM_MIN = 2;

const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  "g",
);

export type AllowedIssue = "empty" | "too_short" | "too_long" | "full" | "duplicate";

export function cleanAllowedItem(raw: string): string {
  return raw.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
}

export function normalizeAllowedApps(raw: readonly unknown[]): string[] {
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const text = cleanAllowedItem(item);
    if (text.length < ALLOWED_ITEM_MIN || text.length > ALLOWED_ITEM_MAX) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length >= ALLOWED_MAX) break;
  }
  return kept;
}

export function addAllowedApp(
  existing: readonly string[],
  raw: string,
): { ok: true; apps: string[] } | { ok: false; reason: AllowedIssue } {
  const text = cleanAllowedItem(raw);
  if (!text) return { ok: false, reason: "empty" };
  if (text.length < ALLOWED_ITEM_MIN) return { ok: false, reason: "too_short" };
  if (text.length > ALLOWED_ITEM_MAX) return { ok: false, reason: "too_long" };
  if (existing.length >= ALLOWED_MAX) return { ok: false, reason: "full" };
  if (existing.some((item) => item.toLowerCase() === text.toLowerCase())) {
    return { ok: false, reason: "duplicate" };
  }
  return { ok: true, apps: [...existing, text] };
}

export function allowedIssueMessage(reason: AllowedIssue): string {
  if (reason === "empty") return "Enter an app name or a site.";
  if (reason === "too_short") return "Use at least 2 characters.";
  if (reason === "too_long") return "Keep it to 60 characters.";
  if (reason === "full") return "You can save up to 20 apps and sites.";
  return "That app or site is already on the list.";
}
