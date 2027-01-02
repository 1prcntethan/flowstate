import { callerEmail, type ApiEvent } from "../auth";
import { s3AvatarStore, type AvatarStore } from "../avatars";
import { cognitoAdmin, type CognitoAdmin } from "../cognitoAdmin";
import { json, type ApiResult } from "../http";
import { asProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Store, type TransactItem } from "../store";
import { deleteAllSessions } from "./deleteSessions";
import { handleLeaveSquad } from "./leaveSquad";
import { requireCaller } from "./shared";

async function dropFollow(store: Store, followerId: string, followeeId: string): Promise<void> {
  const tables = tableNames();
  const existing = await store.get(tables.follows, { followerId, followeeId });
  if (!existing) return;
  const follower = await store.get(tables.users, { userId: followerId });
  const followee = await store.get(tables.users, { userId: followeeId });
  const followingCount = typeof follower?.followingCount === "number" ? follower.followingCount : 0;
  const followerCount = typeof followee?.followerCount === "number" ? followee.followerCount : 0;
  const writes: TransactItem[] = [
    {
      kind: "delete",
      table: tables.follows,
      key: { followerId, followeeId },
      ifExists: "followerId",
    },
  ];
  if (follower && followingCount >= 1) {
    writes.push({
      kind: "update",
      table: tables.users,
      key: { userId: followerId },
      add: { followingCount: -1 },
      conditions: [{ op: "gte", field: "followingCount", value: 1 }],
    });
  }
  if (followee && followerCount >= 1 && followeeId !== followerId) {
    writes.push({
      kind: "update",
      table: tables.users,
      key: { userId: followeeId },
      add: { followerCount: -1 },
      conditions: [{ op: "gte", field: "followerCount", value: 1 }],
    });
  }
  try {
    await store.transact(writes);
  } catch (error) {
    if (!(error instanceof ConditionalError)) throw error;
    const still = await store.get(tables.follows, { followerId, followeeId });
    if (!still) return;
    await store.transact([
      {
        kind: "delete",
        table: tables.follows,
        key: { followerId, followeeId },
      },
    ]);
  }
}

export async function handleDeleteMe(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
  cognito: CognitoAdmin = cognitoAdmin(),
): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const tables = tableNames();
  const existing = await store.get(tables.users, { userId: caller.userId });
  const profile = existing ? asProfile(caller.userId, existing) : null;

  await deleteAllSessions(store, caller.userId);

  const following = await store.queryFollows(tables.follows, caller.userId);
  for (const row of following) {
    if (typeof row.followeeId === "string") await dropFollow(store, caller.userId, row.followeeId);
  }
  const followers = await store.queryFollowers(tables.follows, caller.userId);
  for (const row of followers) {
    if (typeof row.followerId === "string") await dropFollow(store, row.followerId, caller.userId);
  }

  const blocks = await store.queryBlocks(tables.blocks, caller.userId);
  for (const row of blocks) {
    if (typeof row.blockedId !== "string") continue;
    await store.transact([
      {
        kind: "delete",
        table: tables.blocks,
        key: { blockerId: caller.userId, blockedId: row.blockedId },
      },
    ]);
  }
  const blockedBy = await store.queryBlocked(tables.blocks, caller.userId);
  for (const row of blockedBy) {
    if (typeof row.blockerId !== "string") continue;
    await store.transact([
      {
        kind: "delete",
        table: tables.blocks,
        key: { blockerId: row.blockerId, blockedId: caller.userId },
      },
    ]);
  }
  const reports = await store.queryReports(tables.reports, caller.userId);
  for (const row of reports) {
    if (typeof row.reportKey !== "string") continue;
    await store.transact([
      {
        kind: "delete",
        table: tables.reports,
        key: { reporterId: caller.userId, reportKey: row.reportKey },
      },
    ]);
  }
  const reportsAbout = await store.queryReportsAbout(tables.reports, caller.userId);
  for (const row of reportsAbout) {
    if (typeof row.reporterId !== "string" || typeof row.reportKey !== "string") continue;
    await store.transact([
      {
        kind: "delete",
        table: tables.reports,
        key: { reporterId: row.reporterId, reportKey: row.reportKey },
      },
    ]);
  }

  const memberships = await store.queryUserGroups(tables.groups, caller.userId);
  for (const row of memberships) {
    const squadId = typeof row.groupId === "string" ? row.groupId : "";
    if (!squadId) continue;
    const left = await handleLeaveSquad(
      {
        ...event,
        pathParameters: { ...(event.pathParameters ?? {}), squadId },
      },
      store,
    );
    if (left.statusCode >= 400 && left.statusCode !== 404) {
      throw new Error("Could not leave a squad while deleting this account");
    }
  }

  try {
    await cognito.deleteUser(caller.userId, callerEmail(event));
  } catch {
    return json(500, { error: "Could not finish deleting this account. Try again." });
  }

  if (profile?.username) {
    try {
      await store.transact([
        {
          kind: "delete",
          table: tables.usernames,
          key: { username: profile.username },
          userId: caller.userId,
          ifExists: "username",
        },
      ]);
    } catch (error) {
      if (!(error instanceof ConditionalError)) throw error;
    }
  }

  if (profile?.avatarKey) {
    try {
      await avatars.delete(profile.avatarKey);
    } catch {
      // Best-effort object cleanup; the account row still goes away.
    }
  }
  try {
    await avatars.deletePrefix(`pending/${caller.userId}/`);
  } catch {
    // Best-effort cleanup of unconfirmed uploads; lifecycle still expires them.
  }

  if (existing) {
    try {
      await store.transact([
        {
          kind: "delete",
          table: tables.users,
          key: { userId: caller.userId },
          ifExists: "userId",
        },
      ]);
    } catch (error) {
      if (!(error instanceof ConditionalError)) throw error;
    }
  }

  return json(200, { deleted: true });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleDeleteMe(event, dynamoStore());
}
