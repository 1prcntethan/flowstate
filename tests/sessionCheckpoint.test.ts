import { describe, expect, it } from "vitest";
import { readPendingSessions } from "../src/main/pendingSession";
import {
  ACTIVE_SESSION_KEY,
  clearActiveSessionCheckpoint,
  readActiveSessionCheckpoint,
  recoverActiveSessionCheckpoint,
  writeActiveSessionCheckpoint,
} from "../src/main/sessionCheckpoint";

function memoryStore() {
  const data = new Map<string, unknown>();
  return {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      data.set(key, value);
    },
    delete: (key: string) => {
      data.delete(key);
    },
  };
}

describe("active session checkpoints", () => {
  it("stores only end-of-session fields and drops screenshots or OCR text", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        subject: "Calculus",
        durationMinutes: 12,
        clientSessionId: "session-1",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T17:12:00.000Z",
        trackingEnabled: true,
        screenshot: "nope",
        ocrText: "secret",
      },
      target,
    );
    expect(readActiveSessionCheckpoint(target)?.payload).toEqual({
      subject: "Calculus",
      durationMinutes: 12,
      clientSessionId: "session-1",
      startedAt: "2026-12-19T17:00:00.000Z",
      endedAt: "2026-12-19T17:12:00.000Z",
      trackingEnabled: true,
    });
  });

  it("turns a leftover checkpoint into a pending draft for the same user", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        subject: "History",
        clientSessionId: "session-2",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T17:20:00.000Z",
        trackingEnabled: false,
        noData: false,
        focusScore: null,
        pointsEarned: 4,
      },
      target,
    );

    expect(recoverActiveSessionCheckpoint("b@example.com", target)).toBeNull();
    expect(readActiveSessionCheckpoint(target)?.userId).toBe("a@example.com");

    const recovered = recoverActiveSessionCheckpoint("a@example.com", target);
    expect(recovered).toMatchObject({
      clientSessionId: "session-2",
      startedAt: "2026-12-19T17:00:00.000Z",
      endedAt: "2026-12-19T17:20:00.000Z",
      durationMinutes: 20,
      trackingEnabled: false,
    });
    expect(readPendingSessions(target)).toEqual([{ userId: "a@example.com", payload: recovered }]);
    expect(target.get(ACTIVE_SESSION_KEY)).toBeUndefined();
  });

  it("discards a checkpoint shorter than one minute", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "session-short",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T17:00:40.000Z",
        trackingEnabled: true,
      },
      target,
    );
    expect(recoverActiveSessionCheckpoint("a@example.com", target)).toBeNull();
    expect(readPendingSessions(target)).toEqual([]);
    clearActiveSessionCheckpoint(target);
  });
});
