export const PENDING_SESSIONS_KEY = "pendingSessions";

export type PendingSession = {
  userId: string;
  payload: Record<string, unknown>;
};

type PendingStore = {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  delete: (key: string) => void;
};

const PAYLOAD_KEYS = [
  "subject",
  "subjects",
  "durationMinutes",
  "focusScore",
  "pointsEarned",
  "todosCompleted",
  "todos",
  "clientSessionId",
  "startedAt",
  "endedAt",
  "trackingEnabled",
  "noData",
] as const;

export function sessionDraftPayload(result: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const key of PAYLOAD_KEYS) {
    if (result[key] !== undefined) payload[key] = result[key];
  }
  return payload;
}

function asPending(value: unknown): PendingSession[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.userId !== "string" || !item.userId) return [];
    if (!item.payload || typeof item.payload !== "object") return [];
    return [{ userId: item.userId, payload: sessionDraftPayload(item.payload as Record<string, unknown>) }];
  });
}

export function readPendingSessions(target: PendingStore): PendingSession[] {
  return asPending(target.get(PENDING_SESSIONS_KEY));
}

export function writePendingSession(
  userId: string,
  payload: Record<string, unknown>,
  target: PendingStore,
): void {
  const draft = sessionDraftPayload(payload);
  const clientSessionId = typeof draft.clientSessionId === "string" ? draft.clientSessionId : "";
  const next = readPendingSessions(target).filter((row) => {
    if (row.userId !== userId) return true;
    const existingId = typeof row.payload.clientSessionId === "string" ? row.payload.clientSessionId : "";
    return !clientSessionId || existingId !== clientSessionId;
  });
  next.push({ userId, payload: draft });
  target.set(PENDING_SESSIONS_KEY, next);
}

export function clearPendingSession(
  userId: string,
  clientSessionId: string | undefined,
  target: PendingStore,
): void {
  const next = readPendingSessions(target).filter((row) => {
    if (row.userId !== userId) return true;
    if (!clientSessionId) return false;
    return row.payload.clientSessionId !== clientSessionId;
  });
  if (next.length === 0) target.delete(PENDING_SESSIONS_KEY);
  else target.set(PENDING_SESSIONS_KEY, next);
}

export function clearPendingSessionsForUser(userId: string, target: PendingStore): void {
  const next = readPendingSessions(target).filter((row) => row.userId !== userId);
  if (next.length === 0) target.delete(PENDING_SESSIONS_KEY);
  else target.set(PENDING_SESSIONS_KEY, next);
}

export function clearAllPendingSessions(target: PendingStore): void {
  target.delete(PENDING_SESSIONS_KEY);
}

export const PENDING_SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

function draftStartedMs(payload: Record<string, unknown>): number | null {
  const started = typeof payload.startedAt === "string" ? Date.parse(payload.startedAt) : Number.NaN;
  if (Number.isFinite(started)) return started;
  const ended = typeof payload.endedAt === "string" ? Date.parse(payload.endedAt) : Number.NaN;
  return Number.isFinite(ended) ? ended : null;
}

export function prunePendingSessions(target: PendingStore, now = () => new Date()): void {
  const cutoff = now().getTime() - PENDING_SESSION_MAX_AGE_MS;
  const next = readPendingSessions(target).filter((row) => {
    const startedMs = draftStartedMs(row.payload);
    return startedMs == null || startedMs >= cutoff;
  });
  if (next.length === 0) target.delete(PENDING_SESSIONS_KEY);
  else target.set(PENDING_SESSIONS_KEY, next);
}

export function isPermanentSessionRejection(status: number | undefined): boolean {
  return status === 400;
}

export async function retryPendingSessions(
  userId: string,
  save: (payload: Record<string, unknown>) => Promise<{ ok: boolean; status?: number }>,
  target: PendingStore,
): Promise<void> {
  const pending = readPendingSessions(target);
  for (const row of pending) {
    if (row.userId !== userId) continue;
    const saved = await save(row.payload);
    const clientSessionId = typeof row.payload.clientSessionId === "string" ? row.payload.clientSessionId : undefined;
    if (saved.ok || isPermanentSessionRejection(saved.status)) {
      clearPendingSession(userId, clientSessionId, target);
    }
  }
}
