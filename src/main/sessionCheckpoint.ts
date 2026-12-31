import { sessionDraftPayload, writePendingSession } from "./pendingSession";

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

export function readActiveSessionCheckpoint(target: CheckpointStore): ActiveSessionCheckpoint | null {
  return asCheckpoint(target.get(ACTIVE_SESSION_KEY));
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
  target.set(ACTIVE_SESSION_KEY, {
    userId,
    checkpointedAt,
    payload: { ...draft, endedAt: checkpointedAt },
  });
}

export function clearActiveSessionCheckpoint(target: CheckpointStore): void {
  target.delete(ACTIVE_SESSION_KEY);
}

export function recoverActiveSessionCheckpoint(
  userId: string,
  target: CheckpointStore,
): Record<string, unknown> | null {
  const checkpoint = readActiveSessionCheckpoint(target);
  if (!checkpoint || checkpoint.userId !== userId) return null;
  clearActiveSessionCheckpoint(target);
  const startedAt = typeof checkpoint.payload.startedAt === "string" ? checkpoint.payload.startedAt : "";
  const endedAt = checkpoint.checkpointedAt;
  const startedMs = Date.parse(startedAt);
  const endedMs = Date.parse(endedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs - startedMs < 60_000) {
    return null;
  }
  const elapsedMinutes = (endedMs - startedMs) / 60_000;
  const payload = {
    ...checkpoint.payload,
    startedAt,
    endedAt,
    durationMinutes: Math.min(1440, Math.max(1, Math.round(elapsedMinutes))),
  };
  writePendingSession(userId, payload, target);
  return payload;
}
