import type { ApiEvent } from "../auth";
import { s3AvatarStore, signedAvatarUrl, type AvatarStore } from "../avatars";
import { badRequest, json, notFound, type ApiResult } from "../http";
import { asProfile } from "../profile";
import { publicRollups } from "../rollups";
import { freshMinutes, pathUsername, readPeriodKeys, resolveUsername } from "../social";
import { visibleStreak } from "../streak";
import { dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleGetUser(event: ApiEvent, store: Store, avatars: AvatarStore = s3AvatarStore()): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const username = pathUsername(event.pathParameters?.username);
  if (!username) return notFound("User not found");
  const keys = readPeriodKeys(event);
  if (!keys.ok) return badRequest(keys.error);

  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");
  const blockedYou = await store.get(tableNames().blocks, { blockerId: targetId, blockedId: caller.userId });
  if (blockedYou && targetId !== caller.userId) return notFound("User not found");
  const item = await store.get(tableNames().users, { userId: targetId });
  if (!item) return notFound("User not found");
  const profile = asProfile(targetId, item);
  const minutes = freshMinutes(profile, keys.todayKey, keys.weekKey);
  const follow = await store.get(tableNames().follows, { followerId: caller.userId, followeeId: targetId });
  const followsYou = await store.get(tableNames().follows, { followerId: targetId, followeeId: caller.userId });
  const rollups = publicRollups(profile, keys.todayKey);

  return json(200, {
    username: profile.username,
    streak: visibleStreak(profile, keys.todayKey),
    todayMinutes: minutes.todayMinutes,
    weekMinutes: minutes.weekMinutes,
    lastStudiedAt: profile.lastStudiedAt,
    followerCount: profile.followerCount,
    followingCount: profile.followingCount,
    isFollowing: Boolean(follow),
    followsYou: Boolean(followsYou) && targetId !== caller.userId,
    isSelf: targetId === caller.userId,
    isBlocked: Boolean(await store.get(tableNames().blocks, { blockerId: caller.userId, blockedId: targetId })),
    dailyRollup: rollups.dailyRollup,
    recentSubjects: rollups.recentSubjects,
    subjectMinutes: rollups.subjectMinutes,
    subjectDaily: rollups.subjectDaily,
    avatarUrl: await signedAvatarUrl(avatars, profile.avatarKey),
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleGetUser(event, dynamoStore());
}
