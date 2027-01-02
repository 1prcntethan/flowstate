import { beforeEach, describe, expect, it } from "vitest";
import type { ApiEvent } from "../src/auth";
import { handleCreateSquad } from "../src/handlers/createSquad";
import { handleFollowUser } from "../src/handlers/followUser";
import { handleFollowersLeaderboard } from "../src/handlers/followersLeaderboard";
import { handleFollowingLeaderboard } from "../src/handlers/followingLeaderboard";
import { handleGetUser } from "../src/handlers/getUser";
import { handleJoinSquad } from "../src/handlers/joinSquad";
import { handleLeaveSquad } from "../src/handlers/leaveSquad";
import { handleListSquads } from "../src/handlers/listSquads";
import { handleSquadLeaderboard } from "../src/handlers/squadLeaderboard";
import { handleUnfollowUser } from "../src/handlers/unfollowUser";
import { handleBlockUser, handleUnblockUser } from "../src/handlers/blockUser";
import { handleReportUser } from "../src/handlers/reportUser";
import { emptyProfile } from "../src/profile";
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
    pathParameters: partial.pathParameters,
    requestContext: sub ? { authorizer: { jwt: { claims: { sub } } } } : { authorizer: { jwt: { claims: {} } } },
  };
}

function body(result: { statusCode: number; body: string }) {
  return JSON.parse(result.body) as Record<string, unknown>;
}

async function seedUser(
  store: MemoryStore,
  userId: string,
  username: string,
  extras: Record<string, unknown> = {},
): Promise<void> {
  await store.put("users", {
    ...emptyProfile(userId),
    username,
    email: `${username}@example.com`,
    todos: [{ id: "t1", text: "Secret todo", done: false, order: 0 }],
    ...extras,
  });
  await store.put("usernames", { username, userId });
}

describe("social auth", () => {
  it("returns 401 on every social route when the JWT sub is missing", async () => {
    const store = new MemoryStore();
    const missing = event({ sub: null, pathParameters: { username: "ethan", squadId: "squad-1" }, body: "{}" });
    expect((await handleGetUser(missing, store)).statusCode).toBe(401);
    expect((await handleFollowUser(missing, store)).statusCode).toBe(401);
    expect((await handleUnfollowUser(missing, store)).statusCode).toBe(401);
    expect((await handleFollowingLeaderboard(missing, store)).statusCode).toBe(401);
    expect((await handleCreateSquad(missing, store)).statusCode).toBe(401);
    expect((await handleJoinSquad(missing, store)).statusCode).toBe(401);
    expect((await handleLeaveSquad(missing, store)).statusCode).toBe(401);
    expect((await handleListSquads(missing, store)).statusCode).toBe(401);
    expect((await handleSquadLeaderboard(missing, store)).statusCode).toBe(401);
    expect((await handleReportUser(missing, store)).statusCode).toBe(401);
    expect((await handleBlockUser(missing, store)).statusCode).toBe(401);
    expect((await handleUnblockUser(missing, store)).statusCode).toBe(401);
  });
});

describe("public profiles and follows", () => {
  let store: MemoryStore;
  beforeEach(async () => {
    store = new MemoryStore();
    await seedUser(store, SUB, "ethan", { streak: 4, todayMinutes: 20, weekMinutes: 50, todayKey: "2026-12-19", weekKey: "2026-W51" });
    await seedUser(store, "user-sub-2", "maya", { streak: 2, todayMinutes: 10, weekMinutes: 30, todayKey: "2026-12-19", weekKey: "2026-W51" });
  });

  it("returns a public profile without email, todos, or userId", async () => {
    const result = await handleGetUser(event({ pathParameters: { username: "Maya" } }), store);
    expect(result.statusCode).toBe(200);
    const profile = body(result);
    expect(profile).toMatchObject({
      username: "maya",
      streak: 2,
      todayMinutes: 10,
      weekMinutes: 30,
      followerCount: 0,
      followingCount: 0,
      isFollowing: false,
      followsYou: false,
      isSelf: false,
      dailyRollup: {},
      recentSubjects: [],
      subjectMinutes: {},
    });
    const raw = JSON.stringify(profile);
    expect(raw).not.toContain("@");
    expect(raw).not.toContain("Secret todo");
    expect(profile.email).toBeUndefined();
    expect(profile.todos).toBeUndefined();
    expect(profile.userId).toBeUndefined();
  });

  it("follows and unfollows idempotently and rejects self-follow", async () => {
    const self = await handleFollowUser(event({ pathParameters: { username: "ethan" } }), store);
    expect(self.statusCode).toBe(400);

    const first = await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    expect(first.statusCode).toBe(200);
    const again = await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    expect(again.statusCode).toBe(200);
    expect((await store.get("users", { userId: SUB }))?.followingCount).toBe(1);
    expect((await store.get("users", { userId: "user-sub-2" }))?.followerCount).toBe(1);

    const profile = await handleGetUser(event({ pathParameters: { username: "maya" } }), store);
    expect(body(profile).isFollowing).toBe(true);
    expect(body(profile).followsYou).toBe(false);

    const left = await handleUnfollowUser(event({ pathParameters: { username: "maya" } }), store);
    expect(left.statusCode).toBe(200);
    const leftAgain = await handleUnfollowUser(event({ pathParameters: { username: "maya" } }), store);
    expect(leftAgain.statusCode).toBe(200);
    expect((await store.get("users", { userId: SUB }))?.followingCount).toBe(0);
    expect((await store.get("users", { userId: "user-sub-2" }))?.followerCount).toBe(0);
  });

  it("records a report, blocks follows, and hides the blocker from the blocked user", async () => {
    await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    await handleFollowUser(event({ sub: "user-sub-2", pathParameters: { username: "ethan" } }), store);

    const reported = await handleReportUser(
      event({ body: JSON.stringify({ username: "maya", reason: "spam", note: "Repeated invites" }) }),
      store,
    );
    expect(reported.statusCode).toBe(200);
    const again = await handleReportUser(
      event({ body: JSON.stringify({ username: "maya", reason: "spam" }) }),
      store,
    );
    expect(body(again).duplicate).toBe(true);
    expect(await store.get("reports", { reporterId: SUB, reportKey: "USER#user-sub-2" })).toMatchObject({
      targetUserId: "user-sub-2",
      reason: "spam",
      note: "Repeated invites",
    });

    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: "Night Owls" }) }), store);
    const squadId = String(body(created).squadId);
    await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: body(created).inviteCode }) }),
      store,
    );
    await seedUser(store, "user-sub-3", "zoe");
    await handleJoinSquad(
      event({ sub: "user-sub-3", body: JSON.stringify({ inviteCode: body(created).inviteCode }) }),
      store,
    );

    const outsider = await handleReportUser(
      event({ sub: "user-sub-4", body: JSON.stringify({ username: "maya", reason: "spam", squadId }) }),
      store,
    );
    expect(outsider.statusCode).toBe(403);

    const firstSquad = await handleReportUser(
      event({ body: JSON.stringify({ username: "maya", reason: "harassment", squadId }) }),
      store,
    );
    expect(firstSquad.statusCode).toBe(200);
    const secondSquad = await handleReportUser(
      event({ body: JSON.stringify({ username: "zoe", reason: "spam", squadId }) }),
      store,
    );
    expect(secondSquad.statusCode).toBe(200);
    expect(body(secondSquad).duplicate).toBeUndefined();
    expect(
      await store.get("reports", { reporterId: SUB, reportKey: `SQUAD#${squadId}#USER#user-sub-2` }),
    ).toMatchObject({ targetUserId: "user-sub-2", squadId });
    expect(
      await store.get("reports", { reporterId: SUB, reportKey: `SQUAD#${squadId}#USER#user-sub-3` }),
    ).toMatchObject({ targetUserId: "user-sub-3", squadId });

    const blocked = await handleBlockUser(event({ pathParameters: { username: "maya" } }), store);
    expect(blocked.statusCode).toBe(200);
    expect(await store.get("follows", { followerId: SUB, followeeId: "user-sub-2" })).toBeUndefined();
    expect(await store.get("follows", { followerId: "user-sub-2", followeeId: SUB })).toBeUndefined();

    const hidden = await handleGetUser(event({ sub: "user-sub-2", pathParameters: { username: "ethan" } }), store);
    expect(hidden.statusCode).toBe(404);
    const visible = await handleGetUser(event({ pathParameters: { username: "maya" } }), store);
    expect(body(visible).isBlocked).toBe(true);

    const followBlocked = await handleFollowUser(
      event({ sub: "user-sub-2", pathParameters: { username: "ethan" } }),
      store,
    );
    expect(followBlocked.statusCode).toBe(404);

    const unblocked = await handleUnblockUser(event({ pathParameters: { username: "maya" } }), store);
    expect(unblocked.statusCode).toBe(200);
    const restored = await handleGetUser(event({ sub: "user-sub-2", pathParameters: { username: "ethan" } }), store);
    expect(restored.statusCode).toBe(200);
  });

  it("rejects following more than 100 people", async () => {
    await store.update("users", { userId: SUB }, { followingCount: 100 });
    const result = await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    expect(result.statusCode).toBe(400);
    expect(String(body(result).error)).toContain("100");
  });

  it("ranks the following leaderboard and zeros stale minutes", async () => {
    await seedUser(store, "user-sub-3", "zoe", {
      streak: 1,
      todayKey: "2026-12-18",
      todayMinutes: 80,
      weekKey: "2026-W50",
      weekMinutes: 90,
    });
    await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    await handleFollowUser(event({ pathParameters: { username: "zoe" } }), store);

    const result = await handleFollowingLeaderboard(
      event({ queryStringParameters: { todayKey: "2026-12-19", weekKey: "2026-W51" } }),
      store,
    );
    expect(result.statusCode).toBe(200);
    const entries = body(result).entries as Array<Record<string, unknown>>;
    expect(entries.map((row) => row.username)).toEqual(["ethan", "maya", "zoe"]);
    expect(entries[2]).toMatchObject({
      username: "zoe",
      todayMinutes: 0,
      weekMinutes: 0,
      studiedToday: false,
      dailyRollup: {},
      recentSubjects: [],
      subjectMinutes: {},
    });
    expect(entries[0].isSelf).toBe(true);
    expect(JSON.stringify(entries)).not.toContain("@");
    expect(JSON.stringify(entries)).not.toContain("Secret todo");
    expect(store.batchChunks.every((size) => size <= 100)).toBe(true);
  });

  it("chunks BatchGetItem when the following list plus self exceeds 100 keys", async () => {
    for (let index = 0; index < 100; index += 1) {
      const userId = `follow-${index}`;
      const username = `user${String(index).padStart(3, "0")}`;
      await seedUser(store, userId, username, { weekMinutes: index, todayMinutes: 1 });
      await store.put("follows", { followerId: SUB, followeeId: userId });
    }
    await store.update("users", { userId: SUB }, { followingCount: 100 });
    const result = await handleFollowingLeaderboard(event(), store);
    expect(result.statusCode).toBe(200);
    expect((body(result).entries as unknown[]).length).toBe(101);
    expect(store.batchChunks).toEqual([100, 1]);
  });
});

describe("study squads", () => {
  let store: MemoryStore;
  beforeEach(async () => {
    store = new MemoryStore();
    await seedUser(store, SUB, "ethan", { weekMinutes: 40, todayMinutes: 15, todayKey: "2026-12-19", weekKey: "2026-W51" });
    await seedUser(store, "user-sub-2", "maya", { weekMinutes: 70, todayMinutes: 5, todayKey: "2026-12-19", weekKey: "2026-W51" });
  });

  it("creates, joins, lists, and ranks a squad without leaking private fields", async () => {
    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: " Night Owls " }) }), store);
    expect(created.statusCode).toBe(200);
    const squad = body(created);
    expect(squad).toMatchObject({ name: "Night Owls", memberCount: 1, role: "owner" });
    expect(String(squad.inviteCode)).toMatch(/^FLOW-[A-Z2-9]{8}$/);

    const joined = await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: String(squad.inviteCode).toLowerCase() }) }),
      store,
    );
    expect(joined.statusCode).toBe(200);
    expect(body(joined).memberCount).toBe(2);

    const again = await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: squad.inviteCode }) }),
      store,
    );
    expect(again.statusCode).toBe(200);
    expect(body(again).memberCount).toBe(2);

    const listed = await handleListSquads(event(), store);
    expect((body(listed).squads as unknown[]).length).toBe(1);

    const board = await handleSquadLeaderboard(event({ pathParameters: { squadId: String(squad.squadId) } }), store);
    expect(board.statusCode).toBe(200);
    const members = body(board).members as Array<Record<string, unknown>>;
    expect(members.map((row) => row.username)).toEqual(["maya", "ethan"]);
    expect(members[1].isSelf).toBe(true);
    expect(members[0]).toMatchObject({ dailyRollup: {}, recentSubjects: [], subjectMinutes: {} });
    const raw = JSON.stringify(body(board));
    expect(raw).not.toContain("@");
    expect(raw).not.toContain("Secret todo");
    expect(members[0].userId).toBeUndefined();
    expect(store.batchChunks.some((size) => size <= 100)).toBe(true);
  });

  it("hides blocked squad members from the leaderboard without removing them", async () => {
    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: "Night Owls" }) }), store);
    const squad = body(created);
    await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: squad.inviteCode }) }),
      store,
    );
    const blocked = await handleBlockUser(event({ pathParameters: { username: "maya" } }), store);
    expect(blocked.statusCode).toBe(200);

    const board = await handleSquadLeaderboard(event({ pathParameters: { squadId: String(squad.squadId) } }), store);
    const members = body(board).members as Array<Record<string, unknown>>;
    expect(members.map((row) => row.username)).toEqual(["ethan"]);
    expect((body(board).squad as Record<string, unknown>).memberCount).toBe(2);

    const blockedView = await handleSquadLeaderboard(
      event({ sub: "user-sub-2", pathParameters: { squadId: String(squad.squadId) } }),
      store,
    );
    expect((body(blockedView).members as Array<Record<string, unknown>>).map((row) => row.username)).toEqual(["maya"]);
    expect(await store.get("groups", { groupId: squad.squadId, itemKey: "MEMBER#user-sub-2" })).toBeTruthy();
  });

  it("still joins an existing 4-character invite code", async () => {
    await store.put("groups", {
      groupId: "legacy-squad",
      itemKey: "META",
      name: "Legacy",
      inviteCode: "FLOW-AB23",
      ownerId: SUB,
      memberCount: 1,
      createdAt: "2026-12-19T18:00:00.000Z",
    });
    await store.put("groups", {
      groupId: "legacy-squad",
      itemKey: "MEMBER#user-sub-1",
      userId: SUB,
      role: "owner",
      joinedAt: "2026-12-19T18:00:00.000Z",
    });
    const joined = await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: "flow-ab23" }) }),
      store,
    );
    expect(joined.statusCode).toBe(200);
    expect(body(joined).memberCount).toBe(2);
  });

  it("locks join attempts after repeated unknown invite codes", async () => {
    const now = () => new Date("2026-12-19T18:00:00.000Z");
    for (let index = 0; index < 10; index += 1) {
      const missed = await handleJoinSquad(
        event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: "FLOW-ZZZZZZZZ" }) }),
        store,
        now,
      );
      expect(missed.statusCode).toBe(404);
    }
    const locked = await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: "FLOW-ZZZZZZZZ" }) }),
      store,
      now,
    );
    expect(locked.statusCode).toBe(429);
  });

  it("returns 409 when a squad is full and 400 when a user already has 10 squads", async () => {
    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: "Full Room" }) }), store);
    const squad = body(created);
    await store.update("groups", { groupId: squad.squadId, itemKey: "META" }, { memberCount: 20 });
    const full = await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: squad.inviteCode }) }),
      store,
    );
    expect(full.statusCode).toBe(409);

    for (let index = 0; index < 10; index += 1) {
      const result = await handleCreateSquad(event({ sub: "user-sub-2", body: JSON.stringify({ name: `Squad ${index}` }) }), store);
      expect(result.statusCode).toBe(200);
    }
    const capped = await handleCreateSquad(event({ sub: "user-sub-2", body: JSON.stringify({ name: "One More" }) }), store);
    expect(capped.statusCode).toBe(400);
  });

  it("removes the squad when the last member leaves and forbids non-members", async () => {
    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: "Solo" }) }), store);
    const squadId = String(body(created).squadId);

    const outsider = await handleSquadLeaderboard(
      event({ sub: "user-sub-2", pathParameters: { squadId } }),
      store,
    );
    expect(outsider.statusCode).toBe(403);

    const left = await handleLeaveSquad(event({ pathParameters: { squadId } }), store);
    expect(left.statusCode).toBe(200);
    expect(await store.get("groups", { groupId: squadId, itemKey: "META" })).toBeUndefined();
    const missing = await handleSquadLeaderboard(event({ pathParameters: { squadId } }), store);
    expect(missing.statusCode).toBe(404);
  });

  it("returns privacy-safe rollups on public, following, and squad reads", async () => {
    await store.update(
      "users",
      { userId: "user-sub-2" },
      {
        dailyRollup: {
          "2026-12-05": { minutes: 40, sessions: 1, focusSum: 70, gradeSum: 70 },
          "2026-12-19": { minutes: 25, sessions: 1, focusSum: 88, gradeSum: 88 },
        },
        recentSubjects: ["Biology", "History"],
        subjectDaily: {
          "2026-12-05": { Old: 40 },
          "2026-12-19": { Biology: 25 },
        },
        screenshot: "nope",
        ocrText: "secret screen",
        focusedApp: "Notes",
      },
    );
    const created = await handleCreateSquad(event({ body: JSON.stringify({ name: "Rollup Club" }) }), store);
    const squadId = String(body(created).squadId);
    await handleJoinSquad(
      event({ sub: "user-sub-2", body: JSON.stringify({ inviteCode: body(created).inviteCode }) }),
      store,
    );
    await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);

    const keys = { todayKey: "2026-12-19", weekKey: "2026-W51" };
    const profile = body(await handleGetUser(event({ pathParameters: { username: "maya" }, queryStringParameters: keys }), store));
    expect(profile).toMatchObject({
      username: "maya",
      dailyRollup: {
        "2026-12-05": { minutes: 40, sessions: 1, focusSum: 70, gradeSum: 70 },
        "2026-12-19": { minutes: 25, sessions: 1, focusSum: 88, gradeSum: 88 },
      },
      recentSubjects: ["Biology", "History"],
      subjectMinutes: { Old: 40, Biology: 25 },
      subjectDaily: {
        "2026-12-05": { Old: 40 },
        "2026-12-19": { Biology: 25 },
      },
    });
    expect(JSON.stringify(profile)).not.toContain("secret screen");
    expect(JSON.stringify(profile)).not.toContain("Notes");

    const following = body(
      await handleFollowingLeaderboard(event({ queryStringParameters: keys }), store),
    ).entries as Array<Record<string, unknown>>;
    const maya = following.find((row) => row.username === "maya");
    expect(maya).toMatchObject({
      recentSubjects: ["Biology", "History"],
      subjectMinutes: { Old: 40, Biology: 25 },
    });
    expect(JSON.stringify(following)).not.toContain("ocrText");

    const board = body(
      await handleSquadLeaderboard(event({ pathParameters: { squadId }, queryStringParameters: keys }), store),
    );
    const members = board.members as Array<Record<string, unknown>>;
    expect(members.find((row) => row.username === "maya")).toMatchObject({
      dailyRollup: {
        "2026-12-05": { minutes: 40, sessions: 1, focusSum: 70, gradeSum: 70 },
        "2026-12-19": { minutes: 25, sessions: 1, focusSum: 88, gradeSum: 88 },
      },
      subjectMinutes: { Old: 40, Biology: 25 },
      subjectDaily: {
        "2026-12-05": { Old: 40 },
        "2026-12-19": { Biology: 25 },
      },
    });
    expect(store.batchChunks.every((size) => size <= 100)).toBe(true);
  });

  it("lists followers so the caller can follow back without exposing emails", async () => {
    await handleFollowUser(event({ sub: "user-sub-2", pathParameters: { username: "ethan" } }), store);
    const incoming = body(await handleGetUser(event({ pathParameters: { username: "maya" } }), store));
    expect(incoming.followsYou).toBe(true);
    expect(incoming.isFollowing).toBe(false);

    const followers = body(await handleFollowersLeaderboard(event(), store)).entries as Array<Record<string, unknown>>;
    expect(followers).toHaveLength(1);
    expect(followers[0]).toMatchObject({ username: "maya", isFollowing: false });
    expect(JSON.stringify(followers)).not.toContain("@");
    expect(JSON.stringify(followers)).not.toContain("example.com");

    await handleFollowUser(event({ pathParameters: { username: "maya" } }), store);
    const after = body(await handleFollowersLeaderboard(event(), store)).entries as Array<Record<string, unknown>>;
    expect(after[0]).toMatchObject({ username: "maya", isFollowing: true });
  });
});
