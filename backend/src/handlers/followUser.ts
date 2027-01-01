import type { ApiEvent } from "../auth";
import { badRequest, json, notFound, type ApiResult } from "../http";
import { MAX_FOLLOWING, pathUsername, resolveUsername } from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { blockedEitherWay } from "./blockUser";
import { loadProfile, requireCaller } from "./shared";

export async function handleFollowUser(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const username = pathUsername(event.pathParameters?.username);
  if (!username) return notFound("User not found");

  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");
  if (targetId === caller.userId) return badRequest("You cannot follow yourself");
  if (await blockedEitherWay(store, caller.userId, targetId)) return notFound("User not found");

  const tables = tableNames();
  const existing = await store.get(tables.follows, { followerId: caller.userId, followeeId: targetId });
  if (existing) return json(200, { username, following: true });

  const callerProfile = await loadProfile(store, caller.userId);
  if (callerProfile.followingCount >= MAX_FOLLOWING) return badRequest("You can follow at most 100 people");
  await loadProfile(store, targetId);

  try {
    await store.transact([
      {
        kind: "put",
        table: tables.follows,
        item: { followerId: caller.userId, followeeId: targetId, createdAt: new Date().toISOString() },
        ifNotExists: "followerId",
      },
      {
        kind: "update",
        table: tables.users,
        key: { userId: caller.userId },
        add: { followingCount: 1 },
        conditions: [{ op: "lt", field: "followingCount", value: MAX_FOLLOWING }],
      },
      {
        kind: "update",
        table: tables.users,
        key: { userId: targetId },
        add: { followerCount: 1 },
      },
    ]);
  } catch (error) {
    if (error instanceof ConditionalError) {
      const raced = await store.get(tables.follows, { followerId: caller.userId, followeeId: targetId });
      if (raced) return json(200, { username, following: true });
      return badRequest("You can follow at most 100 people");
    }
    throw error;
  }
  return json(200, { username, following: true });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleFollowUser(event, dynamoStore());
}
