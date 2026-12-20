import type { ApiEvent } from "../auth";
import { json, notFound, type ApiResult } from "../http";
import { pathUsername, resolveUsername } from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleUnfollowUser(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const username = pathUsername(event.pathParameters?.username);
  if (!username) return notFound("User not found");

  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");

  const tables = tableNames();
  const existing = await store.get(tables.follows, { followerId: caller.userId, followeeId: targetId });
  if (!existing) return json(200, { username, following: false });

  const callerProfile = await store.get(tables.users, { userId: caller.userId });
  const targetProfile = await store.get(tables.users, { userId: targetId });
  const followingCount = typeof callerProfile?.followingCount === "number" ? callerProfile.followingCount : 0;
  const followerCount = typeof targetProfile?.followerCount === "number" ? targetProfile.followerCount : 0;

  const writes = [
    {
      kind: "delete" as const,
      table: tables.follows,
      key: { followerId: caller.userId, followeeId: targetId },
      ifExists: "followerId",
    },
  ];
  const updates = [];
  if (followingCount >= 1) {
    updates.push({
      kind: "update" as const,
      table: tables.users,
      key: { userId: caller.userId },
      add: { followingCount: -1 },
      conditions: [{ op: "gte" as const, field: "followingCount", value: 1 }],
    });
  }
  if (followerCount >= 1) {
    updates.push({
      kind: "update" as const,
      table: tables.users,
      key: { userId: targetId },
      add: { followerCount: -1 },
      conditions: [{ op: "gte" as const, field: "followerCount", value: 1 }],
    });
  }

  try {
    await store.transact([...writes, ...updates]);
  } catch (error) {
    if (error instanceof ConditionalError) {
      const still = await store.get(tables.follows, { followerId: caller.userId, followeeId: targetId });
      if (!still) return json(200, { username, following: false });
    }
    throw error;
  }
  return json(200, { username, following: false });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleUnfollowUser(event, dynamoStore());
}
