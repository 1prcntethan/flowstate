import type { ApiEvent } from "../auth";
import { s3AvatarStore, signedAvatarUrl, type AvatarStore } from "../avatars";
import { badRequest, json, type ApiResult } from "../http";
import { leaderboardRow, loadProfiles, readPeriodKeys, sortLeaderboard } from "../social";
import { dynamoStore, tableNames, type Store } from "../store";
import { blockedUserIds } from "./blockUser";
import { loadProfile, requireCaller } from "./shared";

export async function handleFollowersLeaderboard(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const keys = readPeriodKeys(event);
  if (!keys.ok) return badRequest(keys.error);

  await loadProfile(store, caller.userId);
  const followers = await store.queryFollowers(tableNames().follows, caller.userId);
  const following = await store.queryFollows(tableNames().follows, caller.userId);
  const followingIds = new Set(following.map((row) => String(row.followeeId)));
  const hidden = await blockedUserIds(store, caller.userId);
  const userIds = followers.map((row) => String(row.followerId)).filter((userId) => !hidden.has(userId));
  const profiles = await loadProfiles(store, userIds);
  const rows = sortLeaderboard(
    await Promise.all(
      profiles.map(async (profile) => ({
        ...leaderboardRow(profile, caller.userId, keys.todayKey, keys.weekKey),
        isFollowing: followingIds.has(profile.userId),
        avatarUrl: await signedAvatarUrl(avatars, profile.avatarKey),
      })),
    ),
  );
  return json(200, { entries: rows });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleFollowersLeaderboard(event, dynamoStore());
}
