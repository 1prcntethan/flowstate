export type HistorySession = {
  sessionId: string;
  subjects: string[];
  durationMinutes: number;
  focusScore: number;
  pointsEarned: number;
  todayKey?: string;
};

export type HistorySummary = {
  sessionCount: number;
  totalMinutes: number;
  averageFocus: number;
};

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readSubjects(row: Record<string, unknown>): string[] {
  const listed = Array.isArray(row.subjects)
    ? row.subjects.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  if (listed.length > 0) return listed.map((item) => item.trim());
  if (typeof row.subject === "string" && row.subject.trim()) return [row.subject.trim()];
  return [];
}

export function readHistorySession(row: unknown): HistorySession | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (typeof record.sessionId !== "string" || !record.sessionId.startsWith("SESSION#")) return null;
  const durationMinutes = asFiniteNumber(record.durationMinutes);
  const focusScore = asFiniteNumber(record.focusScore);
  const pointsEarned = asFiniteNumber(record.pointsEarned);
  const subjects = readSubjects(record);
  if (durationMinutes === null || focusScore === null || pointsEarned === null) {
    return null;
  }
  const todayKey =
    typeof record.todayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.todayKey)
      ? record.todayKey
      : undefined;
  return {
    sessionId: record.sessionId,
    subjects,
    durationMinutes,
    focusScore,
    pointsEarned,
    ...(todayKey ? { todayKey } : {}),
  };
}

export function historySubjects(sessions: HistorySession[]): string[] {
  const seen = new Set<string>();
  for (const session of sessions) {
    for (const subject of session.subjects) seen.add(subject);
  }
  return [...seen].sort((left, right) => left.localeCompare(right));
}

export function filterHistory(sessions: HistorySession[], subject: string | null): HistorySession[] {
  if (!subject) return sessions;
  return sessions.filter((session) => session.subjects.includes(subject));
}

export function summarizeHistory(sessions: HistorySession[]): HistorySummary {
  const totalMinutes = sessions.reduce((sum, session) => sum + session.durationMinutes, 0);
  const focusSum = sessions.reduce((sum, session) => sum + session.focusScore, 0);
  return {
    sessionCount: sessions.length,
    totalMinutes,
    averageFocus: sessions.length === 0 ? 0 : Math.round(focusSum / sessions.length),
  };
}

export function formatStudyTime(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${hours}h ${minutes}m`;
}

export function sessionDate(sessionId: string): Date | null {
  const date = new Date(sessionId.replace("SESSION#", ""));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatSessionWhen(sessionId: string): string {
  const date = sessionDate(sessionId);
  if (!date) return "Unknown time";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

export function focusGrade(score: number): string {
  if (score >= 97) return "A+";
  if (score >= 93) return "A";
  if (score >= 90) return "A-";
  if (score >= 87) return "B+";
  if (score >= 83) return "B";
  if (score >= 80) return "B-";
  if (score >= 77) return "C+";
  if (score >= 73) return "C";
  if (score >= 70) return "C-";
  if (score >= 67) return "D+";
  if (score >= 63) return "D";
  if (score >= 60) return "D-";
  return "F";
}

export function gradeTone(score: number): "green" | "amber" | "red" {
  if (score >= 90) return "green";
  if (score >= 70) return "amber";
  return "red";
}
