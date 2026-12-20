import type { ApiEvent } from "../auth";
import { badRequest, json, type ApiResult } from "../http";
import { leaderboardRow, loadProfiles, readPeriodKeys, sortLeaderboard } from "../social";
import { dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

export async function handleFollowingLeaderboard(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const keys = readPeriodKeys(event);
  if (!keys.ok) return badRequest(keys.error);

  await loadProfile(store, caller.userId);
  const follows = await store.queryFollows(tableNames().follows, caller.userId);
  const userIds = [caller.userId, ...follows.map((row) => String(row.followeeId))];
  const profiles = await loadProfiles(store, userIds);
  const rows = sortLeaderboard(profiles.map((profile) => leaderboardRow(profile, caller.userId, keys.todayKey, keys.weekKey)));
  return json(200, { entries: rows });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleFollowingLeaderboard(event, dynamoStore());
}
