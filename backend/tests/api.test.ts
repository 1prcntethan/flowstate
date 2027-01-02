import { beforeEach, describe, expect, it } from "vitest";
import { handleDeleteMe } from "../src/handlers/deleteMe";
import { handleDeleteSessions } from "../src/handlers/deleteSessions";
import { handleGetMe } from "../src/handlers/getMe";
import { handleGetSessions } from "../src/handlers/getSessions";
import { handlePostSession } from "../src/handlers/postSession";
import { handleSetSubjects } from "../src/handlers/setSubjects";
import { handleSetTodos } from "../src/handlers/setTodos";
import { handleSetUsername } from "../src/handlers/setUsername";
import type { ApiEvent } from "../src/auth";
import { pointsFromScore, pointsFromUntracked } from "../src/scoring";
import { MemoryAvatarStore } from "./memoryAvatars";
import { MemoryStore } from "./memoryStore";

process.env.USERS_TABLE = "users";
process.env.USERNAMES_TABLE = "usernames";
process.env.SESSIONS_TABLE = "sessions";
process.env.FOLLOWS_TABLE = "follows";
process.env.GROUPS_TABLE = "groups";
process.env.BLOCKS_TABLE = "blocks";
process.env.REPORTS_TABLE = "reports";

const SUB = "user-sub-1";

function event(partial: Partial<ApiEvent> & { sub?: string | null } = {}): ApiEvent {
  const sub = partial.sub === undefined ? SUB : partial.sub;
  return {
    body: partial.body,
    queryStringParameters: partial.queryStringParameters,
    requestContext: sub
      ? { authorizer: { jwt: { claims: { sub } } } }
      : { authorizer: { jwt: { claims: {} } } },
  };
}

function body(statusBody: { statusCode: number; body: string }) {
  return JSON.parse(statusBody.body) as Record<string, unknown>;
}

function withClock(payload: Record<string, unknown>): Record<string, unknown> {
  const duration = typeof payload.durationMinutes === "number" ? payload.durationMinutes : 30;
  const endedAt = typeof payload.endedAt === "string" ? payload.endedAt : "2026-12-19T18:00:00.000Z";
  return {
    ...payload,
    endedAt,
    startedAt:
      typeof payload.startedAt === "string"
        ? payload.startedAt
        : new Date(Date.parse(endedAt) - duration * 60_000).toISOString(),
  };
}

function postSession(store: MemoryStore, payload: Record<string, unknown>, sub?: string) {
  const bodyPayload = withClock(payload);
  const ended = Date.parse(String(bodyPayload.endedAt));
  return handlePostSession(
    event({ ...(sub ? { sub } : {}), body: JSON.stringify(bodyPayload) }),
    store,
    () => new Date(ended + 60_000),
  );
}

describe("auth", () => {
  it("returns 401 when the JWT sub is missing", async () => {
    const store = new MemoryStore();
    const missing = event({ sub: null, body: JSON.stringify({ userId: "attacker" }) });
    expect((await handleGetMe(missing, store)).statusCode).toBe(401);
    expect((await handleSetUsername(missing, store)).statusCode).toBe(401);
    expect((await handleSetSubjects(missing, store)).statusCode).toBe(401);
    expect((await handleSetTodos(missing, store)).statusCode).toBe(401);
    expect((await handlePostSession(missing, store)).statusCode).toBe(401);
    expect((await handleGetSessions(missing, store)).statusCode).toBe(401);
    expect((await handleDeleteSessions(missing, store)).statusCode).toBe(401);
    expect((await handleDeleteMe(missing, store)).statusCode).toBe(401);
  });
});

describe("GET /me", () => {
  let store: MemoryStore;
  beforeEach(() => {
    store = new MemoryStore();
  });

  it("lazily creates a profile and never returns email", async () => {
    const result = await handleGetMe(event(), store);
    expect(result.statusCode).toBe(200);
    const profile = body(result);
    expect(profile).toMatchObject({
      userId: SUB,
      username: null,
      subjects: [],
      coins: 0,
      streak: 0,
      todos: [],
      todayMinutes: 0,
      weekMinutes: 0,
      followerCount: 0,
      followingCount: 0,
    });
    expect(JSON.stringify(profile)).not.toContain("@");
    expect(profile.email).toBeUndefined();
  });

  it("ignores a userId in the body or query and uses the JWT sub", async () => {
    const result = await handleGetMe(
      event({
        body: JSON.stringify({ userId: "attacker" }),
        queryStringParameters: { userId: "attacker" },
      }),
      store,
    );
    expect(result.statusCode).toBe(200);
    expect(body(result).userId).toBe(SUB);
  });

  it("returns zero for stale today and week minutes", async () => {
    await store.put("users", {
      userId: SUB,
      username: "ethan",
      subjects: [],
      coins: 4,
      streak: 2,
      todos: [],
      todayKey: "2026-12-18",
      todayMinutes: 40,
      weekKey: "2026-W50",
      weekMinutes: 90,
      lastStudiedAt: "2026-12-18T12:00:00.000Z",
      followerCount: 0,
      followingCount: 0,
    });
    const result = await handleGetMe(
      event({ queryStringParameters: { todayKey: "2026-12-19", weekKey: "2026-W51" } }),
      store,
    );
    expect(body(result)).toMatchObject({ todayMinutes: 0, weekMinutes: 0, todayKey: "2026-12-18", streak: 2 });
  });

  it("shows a zero streak after a missed day", async () => {
    await store.put("users", {
      userId: SUB,
      username: "ethan",
      subjects: [],
      coins: 4,
      streak: 4,
      todos: [],
      todayKey: "2026-12-17",
      todayMinutes: 40,
      weekKey: "2026-W50",
      weekMinutes: 90,
      lastStudiedAt: "2026-12-17T12:00:00.000Z",
      followerCount: 0,
      followingCount: 0,
    });
    const result = await handleGetMe(
      event({ queryStringParameters: { todayKey: "2026-12-19", weekKey: "2026-W51" } }),
      store,
    );
    expect(body(result).streak).toBe(0);
  });
});

describe("POST /me/username", () => {
  it("rejects invalid and reserved names", async () => {
    const store = new MemoryStore();
    for (const username of ["ab", "Admin!", "admin", "flowstate", "support", "me", "system", "mod", "root"]) {
      const result = await handleSetUsername(event({ body: JSON.stringify({ username }) }), store);
      expect(result.statusCode).toBe(400);
    }
  });

  it("claims a username and returns 409 when it is taken", async () => {
    const store = new MemoryStore();
    const first = await handleSetUsername(event({ body: JSON.stringify({ username: "Ethan.P" }) }), store);
    expect(first.statusCode).toBe(200);
    expect(body(first).username).toBe("ethan.p");

    const other = await handleSetUsername(
      event({ sub: "user-sub-2", body: JSON.stringify({ username: "ethan.p" }) }),
      store,
    );
    expect(other.statusCode).toBe(409);
  });

  it("releases the previous username when the caller changes it", async () => {
    const store = new MemoryStore();
    await handleSetUsername(event({ body: JSON.stringify({ username: "first_name" }) }), store);
    const changed = await handleSetUsername(event({ body: JSON.stringify({ username: "second_name" }) }), store);
    expect(changed.statusCode).toBe(200);
    const taken = await handleSetUsername(
      event({ sub: "user-sub-2", body: JSON.stringify({ username: "first_name" }) }),
      store,
    );
    expect(taken.statusCode).toBe(200);
  });

  it("blocks another username change for 14 days", async () => {
    const store = new MemoryStore();
    const start = new Date("2026-12-01T00:00:00.000Z");
    await handleSetUsername(event({ body: JSON.stringify({ username: "first_name" }) }), store, () => start);
    const firstChange = await handleSetUsername(
      event({ body: JSON.stringify({ username: "second_name" }) }),
      store,
      () => start,
    );
    expect(firstChange.statusCode).toBe(200);
    const tooSoon = await handleSetUsername(
      event({ body: JSON.stringify({ username: "third_name" }) }),
      store,
      () => new Date("2026-12-10T00:00:00.000Z"),
    );
    expect(tooSoon.statusCode).toBe(400);
    const later = await handleSetUsername(
      event({ body: JSON.stringify({ username: "third_name" }) }),
      store,
      () => new Date("2026-12-16T00:00:00.000Z"),
    );
    expect(later.statusCode).toBe(200);
  });
});

describe("PUT /me/subjects and /me/todos", () => {
  it("stores unique subjects and rejects duplicates", async () => {
    const store = new MemoryStore();
    const saved = await handleSetSubjects(event({ body: JSON.stringify({ subjects: [" Calculus ", "History"] }) }), store);
    expect(saved.statusCode).toBe(200);
    expect(body(saved).subjects).toEqual(["Calculus", "History"]);
    const duplicate = await handleSetSubjects(event({ body: JSON.stringify({ subjects: ["Math", "Math"] }) }), store);
    expect(duplicate.statusCode).toBe(400);
  });

  it("rejects more than 10 active todos and text over 100 characters", async () => {
    const store = new MemoryStore();
    const active = Array.from({ length: 11 }, (_, index) => ({ text: `Task ${index}`, done: false }));
    const tooMany = await handleSetTodos(event({ body: JSON.stringify({ todos: active }) }), store);
    expect(tooMany.statusCode).toBe(400);
    expect(String(body(tooMany).error)).toContain("10 active");

    const long = await handleSetTodos(
      event({ body: JSON.stringify({ todos: [{ text: "x".repeat(101), done: false }] }) }),
      store,
    );
    expect(long.statusCode).toBe(400);
    expect(String(body(long).error)).toContain("100");

    const ok = await handleSetTodos(
      event({
        body: JSON.stringify({
          todos: [
            ...Array.from({ length: 10 }, (_, index) => ({ text: `Open ${index}`, done: false })),
            { text: "Done task", done: true },
          ],
        }),
      }),
      store,
    );
    expect(ok.statusCode).toBe(200);
  });
});

describe("sessions", () => {
  const session = {
    durationMinutes: 30,
    subject: "Calculus",
    onTaskPercent: 91,
    coinsDelta: 12,
    newStreak: 3,
    todayKey: "2026-12-19",
    weekKey: "2026-W51",
    endedAt: "2026-12-19T18:00:00.000Z",
  };

  it("adds minutes on the same day and resets them after a rollover", async () => {
    const store = new MemoryStore();
    const firstCoins = pointsFromScore(91, 30);
    const secondCoins = pointsFromScore(91, 15);
    const first = await postSession(store, session);
    expect(first.statusCode).toBe(200);
    expect(body(first).profile).toMatchObject({ coins: firstCoins, streak: 1, todayMinutes: 30, weekMinutes: 30 });
    expect(body(first).session).toMatchObject({ coinsDelta: firstCoins, newStreak: 1 });

    const second = await postSession(store, { ...session, durationMinutes: 15, coinsDelta: 4, endedAt: "2026-12-19T19:00:00.000Z" });
    expect(body(second).profile).toMatchObject({ coins: firstCoins + secondCoins, streak: 1, todayMinutes: 45, weekMinutes: 45 });

    const nextDay = await postSession(store, {
      ...session,
      durationMinutes: 20,
      todayKey: "2026-12-20",
      weekKey: "2026-W51",
      endedAt: "2026-12-20T18:00:00.000Z",
    });
    expect(body(nextDay).profile).toMatchObject({ todayKey: "2026-12-20", todayMinutes: 20, weekMinutes: 65, streak: 2 });

    const nextWeek = await postSession(store, {
      ...session,
      durationMinutes: 10,
      todayKey: "2026-12-21",
      weekKey: "2026-W52",
      endedAt: "2026-12-21T18:00:00.000Z",
    });
    expect(body(nextWeek).profile).toMatchObject({ weekKey: "2026-W52", weekMinutes: 10, todayMinutes: 10, streak: 3 });
    expect(body(first).profile).toMatchObject({
      dailyRollup: { "2026-12-19": { minutes: 30, sessions: 1, focusSum: 91, gradeSum: 91 } },
      recentSubjects: ["Calculus"],
      subjectDaily: { "2026-12-19": { Calculus: 30 } },
    });
    expect(body(first).session).toMatchObject({ subject: "Calculus", subjects: ["Calculus"] });
  });

  it("stores multi-subject sessions as separate labels", async () => {
    const store = new MemoryStore();
    const saved = await postSession(store, {
      ...session,
      subject: "Math, CS",
      subjects: ["Math", "CS"],
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).session).toMatchObject({ subject: "Math, CS", subjects: ["Math", "CS"] });
    expect(body(saved).profile).toMatchObject({
      recentSubjects: ["Math", "CS"],
      subjectDaily: { "2026-12-19": { Math: 15, CS: 15 } },
    });
  });

  it("keeps year rollups when an older user record has no rollup fields", async () => {
    const store = new MemoryStore();
    await store.put("users", {
      userId: SUB,
      username: "ethan",
      subjects: [],
      coins: 0,
      streak: 0,
      todos: [],
      todayKey: "2026-12-18",
      todayMinutes: 10,
      weekKey: "2026-W51",
      weekMinutes: 10,
      lastStudiedAt: "2026-12-18T12:00:00.000Z",
      followerCount: 0,
      followingCount: 0,
    });
    const saved = await postSession(store, {
      durationMinutes: 25,
      subject: "Biology",
      onTaskPercent: 84,
      coinsDelta: 8,
      newStreak: 2,
      todayKey: "2026-12-19",
      weekKey: "2026-W51",
      endedAt: "2026-12-19T18:00:00.000Z",
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).profile).toMatchObject({
      dailyRollup: { "2026-12-19": { minutes: 25, sessions: 1, focusSum: 84, gradeSum: 84 } },
      recentSubjects: ["Biology"],
    });
  });

  it("lists today and all sessions for the caller only", async () => {
    const store = new MemoryStore();
    await postSession(store, session);
    await postSession(store, {
      ...session,
      todayKey: "2026-12-18",
      endedAt: "2026-12-18T18:00:00.000Z",
    });
    await postSession(store, { ...session, endedAt: "2026-12-19T20:00:00.000Z" }, "user-sub-2");

    const today = await handleGetSessions(
      event({ queryStringParameters: { range: "today", todayKey: "2026-12-19" } }),
      store,
    );
    const todaySessions = body(today).sessions as Array<Record<string, unknown>>;
    expect(todaySessions).toHaveLength(1);
    expect(todaySessions[0].todayKey).toBe("2026-12-19");
    expect(todaySessions[0].userId).toBeUndefined();

    const ranged = await handleGetSessions(
      event({
        queryStringParameters: {
          range: "today",
          todayStart: "2026-12-19T00:00:00.000Z",
          todayEnd: "2026-12-19T23:59:59.999Z",
        },
      }),
      store,
    );
    expect((body(ranged).sessions as unknown[]).length).toBe(1);

    const span = await handleGetSessions(
      event({
        queryStringParameters: {
          range: "span",
          start: "2026-12-19T00:00:00.000Z",
          end: "2026-12-19T23:59:59.999Z",
        },
      }),
      store,
    );
    expect((body(span).sessions as unknown[]).length).toBe(1);
    expect(
      (await handleGetSessions(event({ queryStringParameters: { range: "span" } }), store)).statusCode,
    ).toBe(400);

    const all = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(all).sessions as unknown[]).length).toBe(2);

    const page = await handleGetSessions(event({ queryStringParameters: { range: "all", limit: "1" } }), store);
    const pageBody = body(page);
    expect((pageBody.sessions as unknown[]).length).toBe(1);
    expect(typeof pageBody.nextToken).toBe("string");
    const next = await handleGetSessions(
      event({ queryStringParameters: { range: "all", limit: "1", nextToken: String(pageBody.nextToken) } }),
      store,
    );
    expect((body(next).sessions as unknown[]).length).toBe(1);
  });

  it("ignores client coins and streak and does not double-apply a retry", async () => {
    const store = new MemoryStore();
    const first = await postSession(store, { ...session, coinsDelta: 9999, newStreak: 40 });
    expect(body(first).profile).toMatchObject({ coins: pointsFromScore(91, 30), streak: 1 });
    const retry = await postSession(store, { ...session, coinsDelta: 9999, newStreak: 40 });
    expect(retry.statusCode).toBe(200);
    expect(body(retry).duplicate).toBe(true);
    expect(body(retry).profile).toMatchObject({ coins: pointsFromScore(91, 30), streak: 1, todayMinutes: 30 });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(1);
  });

  it("stores todos with the session when they are sent", async () => {
    const store = new MemoryStore();
    const saved = await postSession(store, {
      ...session,
      todos: [{ id: "t1", text: "Read chapter 4", done: false, order: 0 }],
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).profile).toMatchObject({
      todos: [{ id: "t1", text: "Read chapter 4", done: false, order: 0 }],
    });
  });

  it("awards reduced coins and skips focus rollups when tracking is off", async () => {
    const store = new MemoryStore();
    const saved = await postSession(store, {
      ...session,
      trackingEnabled: false,
      onTaskPercent: 100,
      coinsDelta: 9999,
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).session).toMatchObject({
      trackingEnabled: false,
      coinsDelta: pointsFromUntracked(30),
    });
    expect(body(saved).profile).toMatchObject({
      coins: pointsFromUntracked(30),
      streak: 1,
      todayMinutes: 0,
      weekMinutes: 0,
      dailyRollup: { "2026-12-19": { minutes: 0, sessions: 0, focusSum: 0, gradeSum: 0 } },
    });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    const sessions = body(listed).sessions as Array<Record<string, unknown>>;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ durationMinutes: 30, trackingEnabled: false });
  });

  it("keeps tracked leaderboard minutes when a later session has tracking off", async () => {
    const store = new MemoryStore();
    await postSession(store, session);
    const saved = await postSession(store, {
      ...session,
      durationMinutes: 20,
      endedAt: "2026-12-19T19:00:00.000Z",
      trackingEnabled: false,
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).profile).toMatchObject({
      todayMinutes: 30,
      weekMinutes: 30,
      dailyRollup: { "2026-12-19": { minutes: 30, sessions: 1, focusSum: 91, gradeSum: 91 } },
    });
  });

  it("rejects inflated duration, missing timestamps, and mismatched day keys", async () => {
    const store = new MemoryStore();
    const missingTimes = await handlePostSession(
      event({ body: JSON.stringify(session) }),
      store,
      () => new Date("2026-12-19T18:01:00.000Z"),
    );
    expect(missingTimes.statusCode).toBe(400);

    const inflated = await postSession(store, {
      ...session,
      durationMinutes: 90,
      startedAt: "2026-12-19T17:30:00.000Z",
    });
    expect(inflated.statusCode).toBe(400);

    const wrongDay = await postSession(store, { ...session, todayKey: "2026-12-10" });
    expect(wrongDay.statusCode).toBe(400);

    const future = await handlePostSession(
      event({
        body: JSON.stringify(withClock({ ...session, endedAt: "2026-12-21T18:00:00.000Z", todayKey: "2026-12-21" })),
      }),
      store,
      () => new Date("2026-12-19T18:00:00.000Z"),
    );
    expect(future.statusCode).toBe(400);

    const fractional = await postSession(store, { ...session, durationMinutes: 30.5 });
    expect(fractional.statusCode).toBe(400);

    const badTracking = await postSession(store, { ...session, trackingEnabled: "yes" });
    expect(badTracking.statusCode).toBe(400);
  });

  it("zeros a claimed focus percent when tracking is off", async () => {
    const store = new MemoryStore();
    const saved = await postSession(store, {
      ...session,
      trackingEnabled: false,
      onTaskPercent: 100,
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).session).toMatchObject({ trackingEnabled: false, onTaskPercent: 0 });
  });

  it("saves tracking-on no-data sessions without coins, streak, or focus rollups", async () => {
    const store = new MemoryStore();
    await postSession(store, session);
    const saved = await postSession(store, {
      ...session,
      durationMinutes: 20,
      endedAt: "2026-12-19T19:00:00.000Z",
      noData: true,
      onTaskPercent: 99,
      coinsDelta: 9999,
    });
    expect(saved.statusCode).toBe(200);
    expect(body(saved).session).toMatchObject({
      noData: true,
      coinsDelta: 0,
      onTaskPercent: 0,
      durationMinutes: 20,
    });
    expect(body(saved).profile).toMatchObject({
      coins: pointsFromScore(91, 30),
      streak: 1,
      todayMinutes: 30,
      dailyRollup: { "2026-12-19": { minutes: 30, sessions: 1, focusSum: 91, gradeSum: 91 } },
    });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    const sessions = body(listed).sessions as Array<Record<string, unknown>>;
    expect(sessions).toHaveLength(2);
    expect(sessions.some((row) => row.noData === true && row.durationMinutes === 20)).toBe(true);
  });

  it("saves overlapping sessions without stacking ranking minutes", async () => {
    const store = new MemoryStore();
    await postSession(store, { ...session, clientSessionId: "session-a" });
    const overlap = await postSession(store, {
      ...session,
      durationMinutes: 30,
      startedAt: "2026-12-19T17:40:00.000Z",
      endedAt: "2026-12-19T18:10:00.000Z",
      clientSessionId: "session-b",
    });
    expect(overlap.statusCode).toBe(200);
    expect(body(overlap).duplicate).toBeUndefined();
    expect(body(overlap).profile).toMatchObject({
      todayMinutes: 30,
      weekMinutes: 30,
      dailyRollup: { "2026-12-19": { minutes: 30, sessions: 2, focusSum: 182, gradeSum: 182 } },
    });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(2);
  });

  it("does not rank a session that overlaps an earlier ranked session", async () => {
    const store = new MemoryStore();
    await postSession(store, {
      ...session,
      durationMinutes: 120,
      startedAt: "2026-12-19T10:00:00.000Z",
      endedAt: "2026-12-19T12:00:00.000Z",
      clientSessionId: "session-a",
    });
    await postSession(store, {
      ...session,
      durationMinutes: 60,
      startedAt: "2026-12-19T08:00:00.000Z",
      endedAt: "2026-12-19T09:00:00.000Z",
      clientSessionId: "session-b",
    });
    const later = await postSession(store, {
      ...session,
      durationMinutes: 60,
      startedAt: "2026-12-19T10:30:00.000Z",
      endedAt: "2026-12-19T11:30:00.000Z",
      clientSessionId: "session-c",
    });
    expect(later.statusCode).toBe(200);
    expect(body(later).duplicate).toBeUndefined();
    expect(body(later).profile).toMatchObject({
      todayMinutes: 180,
      weekMinutes: 180,
    });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(3);
  });

  it("saves a late session to history without ranking minutes, coins, or streak changes", async () => {
    const store = new MemoryStore();
    await postSession(store, { ...session, clientSessionId: "session-now" });
    const before = await store.get("users", { userId: SUB });
    const late = await handlePostSession(
      event({
        body: JSON.stringify({
          ...session,
          durationMinutes: 40,
          todayKey: "2026-12-16",
          weekKey: "2026-W51",
          startedAt: "2026-12-16T17:00:00.000Z",
          endedAt: "2026-12-16T17:40:00.000Z",
          clientSessionId: "session-late",
        }),
      }),
      store,
      () => new Date("2026-12-19T18:01:00.000Z"),
    );
    expect(late.statusCode).toBe(200);
    expect(body(late).session).toMatchObject({
      durationMinutes: 40,
      coinsDelta: 0,
      ranked: false,
    });
    expect(await store.get("users", { userId: SUB })).toMatchObject({
      coins: before?.coins,
      streak: before?.streak,
      todayKey: before?.todayKey,
      todayMinutes: before?.todayMinutes,
      weekMinutes: before?.weekMinutes,
    });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(2);

    const tooOld = await handlePostSession(
      event({
        body: JSON.stringify({
          ...session,
          todayKey: "2026-12-01",
          weekKey: "2026-W49",
          startedAt: "2026-12-01T17:00:00.000Z",
          endedAt: "2026-12-01T17:30:00.000Z",
          clientSessionId: "session-old",
        }),
      }),
      store,
      () => new Date("2026-12-19T18:01:00.000Z"),
    );
    expect(tooOld.statusCode).toBe(400);
  });

  it("treats a retry with the same clientSessionId as a duplicate", async () => {
    const store = new MemoryStore();
    const first = await postSession(store, { ...session, clientSessionId: "session-retry" });
    expect(first.statusCode).toBe(200);
    const retry = await postSession(store, {
      ...session,
      endedAt: "2026-12-19T18:00:05.000Z",
      clientSessionId: "session-retry",
    });
    expect(retry.statusCode).toBe(200);
    expect(body(retry).duplicate).toBe(true);
    expect(body(retry).profile).toMatchObject({ todayMinutes: 30, weekMinutes: 30 });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(1);
  });

  it("treats a recovered clientSessionId as a duplicate after a later session is saved", async () => {
    const store = new MemoryStore();
    const first = await postSession(store, { ...session, clientSessionId: "session-recovered" });
    expect(first.statusCode).toBe(200);
    const later = await postSession(store, {
      ...session,
      durationMinutes: 20,
      endedAt: "2026-12-19T19:00:00.000Z",
      clientSessionId: "session-later",
    });
    expect(later.statusCode).toBe(200);
    const recovered = await postSession(store, {
      ...session,
      endedAt: "2026-12-19T18:00:08.000Z",
      clientSessionId: "session-recovered",
    });
    expect(recovered.statusCode).toBe(200);
    expect(body(recovered).duplicate).toBe(true);
    expect(body(recovered).session).toMatchObject({ clientSessionId: "session-recovered" });
    expect(body(recovered).profile).toMatchObject({ todayMinutes: 50, weekMinutes: 50 });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(2);
  });
});

describe("DELETE /sessions and /me", () => {
  it("clears session history and study totals", async () => {
    const store = new MemoryStore();
    await postSession(store, {
      durationMinutes: 30,
      subject: "Calculus",
      onTaskPercent: 91,
      todayKey: "2026-12-19",
      weekKey: "2026-W51",
      endedAt: "2026-12-19T18:00:00.000Z",
    });
    const cleared = await handleDeleteSessions(event(), store);
    expect(cleared.statusCode).toBe(200);
    expect(body(cleared)).toMatchObject({ coins: 0, streak: 0, todayMinutes: 0, weekMinutes: 0 });
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(0);
  });

  it("deletes the profile, username, and sessions", async () => {
    const store = new MemoryStore();
    await handleSetUsername(event({ body: JSON.stringify({ username: "ethan" }) }), store);
    await postSession(store, {
      durationMinutes: 20,
      subject: "History",
      onTaskPercent: 80,
      todayKey: "2026-12-19",
      weekKey: "2026-W51",
      endedAt: "2026-12-19T18:00:00.000Z",
    });
    const deletedUsers: string[] = [];
    const result = await handleDeleteMe(event(), store, { delete: async () => undefined } as never, {
      deleteUser: async (userId) => {
        deletedUsers.push(userId);
      },
    });
    expect(result.statusCode).toBe(200);
    expect(deletedUsers).toEqual([SUB]);
    expect(await store.get("users", { userId: SUB })).toBeUndefined();
    expect(await store.get("usernames", { username: "ethan" })).toBeUndefined();
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(0);
  });

  it("keeps the profile when Cognito deletion fails so a retry can finish", async () => {
    const store = new MemoryStore();
    await handleSetUsername(event({ body: JSON.stringify({ username: "ethan" }) }), store);
    await postSession(store, {
      durationMinutes: 20,
      subject: "History",
      onTaskPercent: 80,
      todayKey: "2026-12-19",
      weekKey: "2026-W51",
      endedAt: "2026-12-19T18:00:00.000Z",
    });
    let attempts = 0;
    const cognito = {
      deleteUser: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Cognito unavailable");
      },
    };
    const avatars = { delete: async () => undefined } as never;

    const failed = await handleDeleteMe(event(), store, avatars, cognito);
    expect(failed.statusCode).toBe(500);
    expect(await store.get("users", { userId: SUB })).toBeTruthy();
    expect(await store.get("usernames", { username: "ethan" })).toMatchObject({ userId: SUB });

    const retried = await handleDeleteMe(event(), store, avatars, cognito);
    expect(retried.statusCode).toBe(200);
    expect(attempts).toBe(2);
    expect(await store.get("users", { userId: SUB })).toBeUndefined();
    const listed = await handleGetSessions(event({ queryStringParameters: { range: "all" } }), store);
    expect((body(listed).sessions as unknown[]).length).toBe(0);
  });

  it("does not release a username another user claimed before a delete retry", async () => {
    const store = new MemoryStore();
    await handleSetUsername(event({ body: JSON.stringify({ username: "ethan" }) }), store);
    let attempts = 0;
    const cognito = {
      deleteUser: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Cognito unavailable");
      },
    };
    const avatars = { delete: async () => undefined } as never;

    const failed = await handleDeleteMe(event(), store, avatars, cognito);
    expect(failed.statusCode).toBe(500);
    expect(await store.get("users", { userId: SUB })).toMatchObject({ username: "ethan" });
    expect(await store.get("usernames", { username: "ethan" })).toMatchObject({ userId: SUB });

    const claimed = await handleSetUsername(
      event({ sub: "user-sub-2", body: JSON.stringify({ username: "ethan" }) }),
      store,
    );
    expect(claimed.statusCode).toBe(409);
    expect(await store.get("usernames", { username: "ethan" })).toMatchObject({ userId: SUB });

    const retried = await handleDeleteMe(event(), store, avatars, cognito);
    expect(retried.statusCode).toBe(200);
    expect(attempts).toBe(2);
    expect(await store.get("users", { userId: SUB })).toBeUndefined();
    expect(await store.get("usernames", { username: "ethan" })).toBeUndefined();
  });

  it("removes the deleted user's blocks and reports", async () => {
    const store = new MemoryStore();
    await handleSetUsername(event({ body: JSON.stringify({ username: "ethan" }) }), store);
    await store.put("blocks", { blockerId: SUB, blockedId: "user-sub-2" });
    await store.put("blocks", { blockerId: "user-sub-3", blockedId: SUB });
    await store.put("reports", { reporterId: SUB, reportKey: "USER#user-sub-2", targetUserId: "user-sub-2", reason: "spam" });
    await store.put("reports", { reporterId: "user-sub-2", reportKey: "USER#user-sub-1", targetUserId: SUB, reason: "other" });

    const result = await handleDeleteMe(event(), store, { delete: async () => undefined } as never, {
      deleteUser: async () => undefined,
    });
    expect(result.statusCode).toBe(200);
    expect(await store.get("blocks", { blockerId: SUB, blockedId: "user-sub-2" })).toBeUndefined();
    expect(await store.get("blocks", { blockerId: "user-sub-3", blockedId: SUB })).toBeUndefined();
    expect(await store.get("reports", { reporterId: SUB, reportKey: "USER#user-sub-2" })).toBeUndefined();
    expect(await store.get("reports", { reporterId: "user-sub-2", reportKey: "USER#user-sub-1" })).toBeUndefined();
  });

  it("deletes pending avatar uploads for the deleted user", async () => {
    const store = new MemoryStore();
    const avatars = new MemoryAvatarStore();
    avatars.put(`pending/${SUB}/1.webp`, "image/webp", new Uint8Array([1]));
    avatars.put("pending/user-sub-2/1.webp", "image/webp", new Uint8Array([1]));
    avatars.put(`avatars/${SUB}/1.webp`, "image/webp", new Uint8Array([1]));
    await store.put("users", { userId: SUB, avatarKey: `avatars/${SUB}/1.webp` });

    const result = await handleDeleteMe(event(), store, avatars, { deleteUser: async () => undefined });
    expect(result.statusCode).toBe(200);
    expect(avatars.objects.has(`pending/${SUB}/1.webp`)).toBe(false);
    expect(avatars.objects.has(`avatars/${SUB}/1.webp`)).toBe(false);
    expect(avatars.objects.has("pending/user-sub-2/1.webp")).toBe(true);
  });

  it("finishes deletion when the profile row is already gone", async () => {
    const store = new MemoryStore();
    const deletedUsers: string[] = [];
    const result = await handleDeleteMe(event(), store, { delete: async () => undefined } as never, {
      deleteUser: async (userId) => {
        deletedUsers.push(userId);
      },
    });
    expect(result.statusCode).toBe(200);
    expect(deletedUsers).toEqual([SUB]);
    expect(await store.get("users", { userId: SUB })).toBeUndefined();
  });
});

describe("privacy", () => {
  it("rejects forbidden screen fields on every write route", async () => {
    const store = new MemoryStore();
    const fields = ["screenshot", "image", "ocrText", "rawOcr", "screenText", "focusedApp", "windowTitle"];
    for (const field of fields) {
      const payload = JSON.stringify({ username: "ethan", subjects: ["Math"], todos: [], [field]: "secret" });
      expect((await handleSetUsername(event({ body: payload }), store)).statusCode).toBe(400);
      expect((await handleSetSubjects(event({ body: payload }), store)).statusCode).toBe(400);
      expect((await handleSetTodos(event({ body: payload }), store)).statusCode).toBe(400);
      expect((await handlePostSession(event({ body: payload }), store)).statusCode).toBe(400);
    }
    const nested = await handleSetTodos(
      event({ body: JSON.stringify({ todos: [{ text: "Read", done: false, ocrText: "page" }] }) }),
      store,
    );
    expect(nested.statusCode).toBe(400);
    expect(String(body(nested).error)).toContain("ocrText");
    const query = await handleGetSessions(
      event({ queryStringParameters: { range: "all", focusedApp: "Notes" } }),
      store,
    );
    expect(query.statusCode).toBe(400);
  });
});
