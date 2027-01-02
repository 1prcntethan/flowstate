import {
  PENDING_SESSION_MAX_AGE_MS,
  clearPendingSessionsForUser,
  sessionDraftPayload,
  writePendingSession,
} from "./pendingSession";

export const ACTIVE_SESSION_KEY = "activeSessionCheckpoint";

export type ActiveSessionCheckpoint = {
  userId: string;
  checkpointedAt: string;
  payload: Record<string, unknown>;
};

type CheckpointStore = {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  delete: (key: string) => void;
};

function asCheckpoint(value: unknown): ActiveSessionCheckpoint | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.userId !== "string" || !row.userId) return null;
  if (typeof row.checkpointedAt !== "string" || !row.checkpointedAt) return null;
  if (!row.payload || typeof row.payload !== "object") return null;
  return {
    userId: row.userId,
    checkpointedAt: row.checkpointedAt,
    payload: sessionDraftPayload(row.payload as Record<string, unknown>),
  };
}

export function readActiveSessionCheckpoints(target: CheckpointStore): ActiveSessionCheckpoint[] {
  const raw = target.get(ACTIVE_SESSION_KEY);
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return rows.flatMap((row) => {
    const checkpoint = asCheckpoint(row);
    return checkpoint ? [checkpoint] : [];
  });
}

export function readActiveSessionCheckpoint(target: CheckpointStore): ActiveSessionCheckpoint | null {
  return readActiveSessionCheckpoints(target)[0] ?? null;
}

function writeCheckpoints(target: CheckpointStore, rows: ActiveSessionCheckpoint[]): void {
  if (rows.length === 0) target.delete(ACTIVE_SESSION_KEY);
  else target.set(ACTIVE_SESSION_KEY, rows);
}

export function writeActiveSessionCheckpoint(
  userId: string,
  payload: Record<string, unknown>,
  target: CheckpointStore,
  now = () => new Date(),
): void {
  const draft = sessionDraftPayload(payload);
  const checkpointedAt =
    typeof draft.endedAt === "string" && draft.endedAt ? draft.endedAt : now().toISOString();
  const next = readActiveSessionCheckpoints(target).filter((row) => row.userId !== userId);
  next.push({
    userId,
    checkpointedAt,
    payload: { ...draft, endedAt: checkpointedAt },
  });
  writeCheckpoints(target, next);
}

export function clearLocalSessionDraftsForUser(userId: string, target: CheckpointStore): void {
  clearPendingSessionsForUser(userId, target);
  clearActiveSessionCheckpoint(target, userId);
}

export function clearActiveSessionCheckpoint(target: CheckpointStore, userId?: string): void {
  if (!userId) {
    target.delete(ACTIVE_SESSION_KEY);
    return;
  }
  writeCheckpoints(
    target,
    readActiveSessionCheckpoints(target).filter((row) => row.userId !== userId),
  );
}

export function pruneActiveSessionCheckpoints(target: CheckpointStore, now = () => new Date()): void {
  const cutoff = now().getTime() - PENDING_SESSION_MAX_AGE_MS;
  writeCheckpoints(
    target,
    readActiveSessionCheckpoints(target).filter((row) => {
      const started = typeof row.payload.startedAt === "string" ? Date.parse(row.payload.startedAt) : Number.NaN;
      const stamped = Number.isFinite(started) ? started : Date.parse(row.checkpointedAt);
      return !Number.isFinite(stamped) || stamped >= cutoff;
    }),
  );
}

export function recoverActiveSessionCheckpoint(
  userId: string,
  target: CheckpointStore,
): Record<string, unknown> | null {
  const checkpoint = readActiveSessionCheckpoints(target).find((row) => row.userId === userId);
  if (!checkpoint) return null;
  clearActiveSessionCheckpoint(target, userId);
  const startedAt = typeof checkpoint.payload.startedAt === "string" ? checkpoint.payload.startedAt : "";
  const endedAt = checkpoint.checkpointedAt;
  const startedMs = Date.parse(startedAt);
  const endedMs = Date.parse(endedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs - startedMs < 60_000) {
    return null;
  }
  const wallMinutes = (endedMs - startedMs) / 60_000;
  const wallCap = Math.min(1440, Math.max(1, Math.round(wallMinutes)));
  const stored = checkpoint.payload.durationMinutes;
  const timerMinutes =
    typeof stored === "number" && Number.isFinite(stored) && stored > 0
      ? Math.min(1440, Math.max(1, Math.round(stored)))
      : wallCap;
  const payload = {
    ...checkpoint.payload,
    startedAt,
    endedAt,
    durationMinutes: Math.min(timerMinutes, wallCap),
  };
  writePendingSession(userId, payload, target);
  return payload;
}
