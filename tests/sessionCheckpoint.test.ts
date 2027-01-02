import { describe, expect, it } from "vitest";
import { readPendingSessions, writePendingSession } from "../src/main/pendingSession";
import {
  ACTIVE_SESSION_KEY,
  clearActiveSessionCheckpoint,
  clearLocalSessionDraftsForUser,
  pruneActiveSessionCheckpoints,
  readActiveSessionCheckpoint,
  readActiveSessionCheckpoints,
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
        durationMinutes: 20,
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

    writeActiveSessionCheckpoint(
      "b@example.com",
      {
        clientSessionId: "session-b",
        startedAt: "2026-12-19T18:00:00.000Z",
        endedAt: "2026-12-19T18:10:00.000Z",
        trackingEnabled: true,
      },
      target,
    );
    expect(recoverActiveSessionCheckpoint("b@example.com", target)?.clientSessionId).toBe("session-b");
    expect(readActiveSessionCheckpoint(target)?.userId).toBe("a@example.com");

    const recovered = recoverActiveSessionCheckpoint("a@example.com", target);
    expect(recovered).toMatchObject({
      clientSessionId: "session-2",
      startedAt: "2026-12-19T17:00:00.000Z",
      endedAt: "2026-12-19T17:20:00.000Z",
      durationMinutes: 20,
      trackingEnabled: false,
    });
    expect(readPendingSessions(target).map((row) => row.userId)).toEqual(["b@example.com", "a@example.com"]);
    expect(readPendingSessions(target).find((row) => row.userId === "a@example.com")?.payload).toEqual(recovered);
    expect(target.get(ACTIVE_SESSION_KEY)).toBeUndefined();
  });

  it("keeps timer minutes when the wall clock includes sleep", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "session-sleep",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T20:00:00.000Z",
        durationMinutes: 25,
        trackingEnabled: true,
      },
      target,
    );
    expect(recoverActiveSessionCheckpoint("a@example.com", target)).toMatchObject({
      clientSessionId: "session-sleep",
      startedAt: "2026-12-19T17:00:00.000Z",
      endedAt: "2026-12-19T20:00:00.000Z",
      durationMinutes: 25,
    });
  });

  it("caps recovered minutes to the wall-clock span", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "session-cap",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T17:20:00.000Z",
        durationMinutes: 90,
        trackingEnabled: true,
      },
      target,
    );
    expect(recoverActiveSessionCheckpoint("a@example.com", target)?.durationMinutes).toBe(20);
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

  it("clears only the deleted user's checkpoint and prunes checkpoints older than 14 days", () => {
    const target = memoryStore();
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "old-a",
        startedAt: "2026-12-01T17:00:00.000Z",
        endedAt: "2026-12-01T17:20:00.000Z",
      },
      target,
    );
    writeActiveSessionCheckpoint(
      "b@example.com",
      {
        clientSessionId: "recent-b",
        startedAt: "2026-12-18T17:00:00.000Z",
        endedAt: "2026-12-18T17:20:00.000Z",
      },
      target,
    );
    clearActiveSessionCheckpoint(target, "a@example.com");
    expect(readActiveSessionCheckpoints(target).map((row) => row.userId)).toEqual(["b@example.com"]);

    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "old-a",
        startedAt: "2026-12-01T17:00:00.000Z",
        endedAt: "2026-12-01T17:20:00.000Z",
      },
      target,
    );
    pruneActiveSessionCheckpoints(target, () => new Date("2026-12-19T18:00:00.000Z"));
    expect(readActiveSessionCheckpoints(target).map((row) => row.userId)).toEqual(["b@example.com"]);
  });

  it("clears pending drafts and crash checkpoints so deleted history cannot be uploaded again", () => {
    const target = memoryStore();
    writePendingSession(
      "a@example.com",
      { clientSessionId: "pending-a", startedAt: "2026-12-19T17:00:00.000Z" },
      target,
    );
    writePendingSession(
      "b@example.com",
      { clientSessionId: "pending-b", startedAt: "2026-12-19T17:00:00.000Z" },
      target,
    );
    writeActiveSessionCheckpoint(
      "a@example.com",
      {
        clientSessionId: "checkpoint-a",
        startedAt: "2026-12-19T17:00:00.000Z",
        endedAt: "2026-12-19T17:20:00.000Z",
      },
      target,
    );
    writeActiveSessionCheckpoint(
      "b@example.com",
      {
        clientSessionId: "checkpoint-b",
        startedAt: "2026-12-19T18:00:00.000Z",
        endedAt: "2026-12-19T18:20:00.000Z",
      },
      target,
    );

    clearLocalSessionDraftsForUser("a@example.com", target);

    expect(readPendingSessions(target)).toEqual([
      { userId: "b@example.com", payload: { clientSessionId: "pending-b", startedAt: "2026-12-19T17:00:00.000Z" } },
    ]);
    expect(readActiveSessionCheckpoints(target).map((row) => row.userId)).toEqual(["b@example.com"]);
    expect(recoverActiveSessionCheckpoint("a@example.com", target)).toBeNull();
  });
});
