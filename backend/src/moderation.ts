export const REPORT_REASONS = ["spam", "harassment", "impersonation", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_NOTE_MAX = 200;
export const REPORT_LIMIT = 10;
export const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function normalizeReportReason(raw: unknown): ReportReason | null {
  if (typeof raw !== "string") return null;
  const reason = raw.trim().toLowerCase();
  return (REPORT_REASONS as readonly string[]).includes(reason) ? (reason as ReportReason) : null;
}

export function normalizeReportNote(raw: unknown): { ok: true; note: string } | { ok: false; error: string } {
  if (raw == null || raw === "") return { ok: true, note: "" };
  if (typeof raw !== "string") return { ok: false, error: "Note must be a string" };
  const note = raw.trim();
  if (note.length > REPORT_NOTE_MAX) return { ok: false, error: "Note must be at most 200 characters" };
  return { ok: true, note };
}

export function reportKey(targetUserId: string, squadId?: string): string {
  return squadId ? `SQUAD#${squadId}#USER#${targetUserId}` : `USER#${targetUserId}`;
}
