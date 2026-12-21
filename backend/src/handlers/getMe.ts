import type { ApiEvent } from "../auth";
import { s3AvatarStore, signedAvatarUrl, type AvatarStore } from "../avatars";
import { json, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { isDayKey, isWeekKey } from "../validate";
import { dynamoStore, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

export async function handleGetMe(event: ApiEvent, store: Store, avatars: AvatarStore = s3AvatarStore()): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const todayKey = event.queryStringParameters?.todayKey;
  const weekKey = event.queryStringParameters?.weekKey;
  if (todayKey && !isDayKey(todayKey)) return json(400, { error: "todayKey must be YYYY-MM-DD" });
  if (weekKey && !isWeekKey(weekKey)) return json(400, { error: "weekKey must be YYYY-Www" });
  const profile = await loadProfile(store, caller.userId);
  const view = publicProfile(profile, todayKey, weekKey);
  return json(200, { ...view, avatarUrl: await signedAvatarUrl(avatars, view.avatarKey) });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleGetMe(event, dynamoStore());
}
