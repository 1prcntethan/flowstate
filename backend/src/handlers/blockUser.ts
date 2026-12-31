import type { ApiEvent } from "../auth";
import { badRequest, json, notFound, type ApiResult } from "../http";
import { pathUsername, resolveUsername } from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store, type TransactItem } from "../store";
import { requireCaller } from "./shared";

export async function blockedEitherWay(store: Store, leftId: string, rightId: string): Promise<boolean> {
  const tables = tableNames();
  const left = await store.get(tables.blocks, { blockerId: leftId, blockedId: rightId });
  const right = await store.get(tables.blocks, { blockerId: rightId, blockedId: leftId });
  return Boolean(left || right);
}

export async function blockedUserIds(store: Store, userId: string): Promise<Set<string>> {
  const tables = tableNames();
  const blocked = await store.queryBlocks(tables.blocks, userId);
  const blockedBy = await store.queryBlocked(tables.blocks, userId);
  const ids = new Set<string>();
  for (const row of blocked) {
    if (typeof row.blockedId === "string") ids.add(row.blockedId);
  }
  for (const row of blockedBy) {
    if (typeof row.blockerId === "string") ids.add(row.blockerId);
  }
  return ids;
}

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
  if (followee && followerCount >= 1) {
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
  }
}

export async function handleBlockUser(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const username = pathUsername(event.pathParameters?.username);
  if (!username) return notFound("User not found");
  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");
  if (targetId === caller.userId) return badRequest("You cannot block yourself");

  const tables = tableNames();
  const existing = await store.get(tables.blocks, { blockerId: caller.userId, blockedId: targetId });
  if (!existing) {
    await store.put(tables.blocks, {
      blockerId: caller.userId,
      blockedId: targetId,
      createdAt: now().toISOString(),
    });
  }

  await dropFollow(store, caller.userId, targetId);
  await dropFollow(store, targetId, caller.userId);
  return json(200, { username, blocked: true });
}

export async function handleUnblockUser(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const username = pathUsername(event.pathParameters?.username);
  if (!username) return notFound("User not found");
  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");

  try {
    await store.transact([
      {
        kind: "delete",
        table: tableNames().blocks,
        key: { blockerId: caller.userId, blockedId: targetId },
      },
    ]);
  } catch {
    // Unblock stays idempotent if the row is already gone.
  }
  return json(200, { username, blocked: false });
}

export async function blockHandler(event: ApiEvent): Promise<ApiResult> {
  return handleBlockUser(event, dynamoStore());
}

export async function unblockHandler(event: ApiEvent): Promise<ApiResult> {
  return handleUnblockUser(event, dynamoStore());
}
