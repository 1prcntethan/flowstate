import { describe, expect, it } from "vitest";
import {
  clearPendingSessionsForUser,
  prunePendingSessions,
  readPendingSessions,
  retryPendingSessions,
  sessionDraftPayload,
  writePendingSession,
} from "../src/main/pendingSession";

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

describe("pending session drafts", () => {
  it("keeps only the session fields already sent to the server", () => {
    expect(
      sessionDraftPayload({
        subject: "Calculus",
        durationMinutes: 25,
        clientSessionId: "session-1",
        screenshot: "nope",
        ocrText: "secret",
      }),
    ).toEqual({
      subject: "Calculus",
      durationMinutes: 25,
      clientSessionId: "session-1",
    });
  });

  it("retries only the signed-in user's draft and keeps failures", async () => {
    const target = memoryStore();
    writePendingSession("a@example.com", { clientSessionId: "a1", durationMinutes: 20 }, target);
    writePendingSession("b@example.com", { clientSessionId: "b1", durationMinutes: 15 }, target);

    const saved: string[] = [];
    await retryPendingSessions(
      "a@example.com",
      async (payload) => {
        saved.push(String(payload.clientSessionId));
        return { ok: payload.clientSessionId !== "a1" };
      },
      target,
    );

    expect(saved).toEqual(["a1"]);
    expect(readPendingSessions(target)).toEqual([
      { userId: "a@example.com", payload: { clientSessionId: "a1", durationMinutes: 20 } },
      { userId: "b@example.com", payload: { clientSessionId: "b1", durationMinutes: 15 } },
    ]);

    await retryPendingSessions("a@example.com", async () => ({ ok: true }), target);
    expect(readPendingSessions(target)).toEqual([
      { userId: "b@example.com", payload: { clientSessionId: "b1", durationMinutes: 15 } },
    ]);
  });

  it("drops a draft after a validation rejection and keeps it after a temporary failure", async () => {
    const target = memoryStore();
    writePendingSession("a@example.com", { clientSessionId: "bad", durationMinutes: 20 }, target);
    writePendingSession("a@example.com", { clientSessionId: "later", durationMinutes: 15 }, target);

    await retryPendingSessions(
      "a@example.com",
      async (payload) => {
        if (payload.clientSessionId === "bad") return { ok: false, status: 400 };
        return { ok: false, status: 503 };
      },
      target,
    );

    expect(readPendingSessions(target)).toEqual([
      { userId: "a@example.com", payload: { clientSessionId: "later", durationMinutes: 15 } },
    ]);

    await retryPendingSessions("a@example.com", async () => ({ ok: false, status: 401 }), target);
    expect(readPendingSessions(target)).toHaveLength(1);
  });

  it("keeps another user's draft when one account is cleared", () => {
    const target = memoryStore();
    writePendingSession("a@example.com", { clientSessionId: "a1", startedAt: "2026-12-19T17:00:00.000Z" }, target);
    writePendingSession("b@example.com", { clientSessionId: "b1", startedAt: "2026-12-19T17:00:00.000Z" }, target);
    clearPendingSessionsForUser("a@example.com", target);
    expect(readPendingSessions(target)).toEqual([
      { userId: "b@example.com", payload: { clientSessionId: "b1", startedAt: "2026-12-19T17:00:00.000Z" } },
    ]);
  });

  it("prunes drafts older than 14 days and keeps newer ones", () => {
    const target = memoryStore();
    writePendingSession(
      "a@example.com",
      { clientSessionId: "old", startedAt: "2026-12-01T17:00:00.000Z" },
      target,
    );
    writePendingSession(
      "b@example.com",
      { clientSessionId: "recent", startedAt: "2026-12-18T17:00:00.000Z" },
      target,
    );
    prunePendingSessions(target, () => new Date("2026-12-19T18:00:00.000Z"));
    expect(readPendingSessions(target)).toEqual([
      { userId: "b@example.com", payload: { clientSessionId: "recent", startedAt: "2026-12-18T17:00:00.000Z" } },
    ]);
  });
});
