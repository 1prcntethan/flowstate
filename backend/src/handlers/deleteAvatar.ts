import type { ApiEvent } from "../auth";
import { s3AvatarStore, type AvatarStore } from "../avatars";
import { json, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

export async function handleDeleteAvatar(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const profile = await loadProfile(store, caller.userId);
  if (profile.avatarKey) {
    try {
      await avatars.delete(profile.avatarKey);
    } catch {
      // Best-effort object cleanup; the profile still drops the key.
    }
  }
  await store.update(tableNames().users, { userId: caller.userId }, { avatarKey: null });
  return json(200, {
    ...publicProfile({ ...profile, avatarKey: null }),
    avatarUrl: null,
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleDeleteAvatar(event, dynamoStore());
}
