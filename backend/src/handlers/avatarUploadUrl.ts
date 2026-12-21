import type { ApiEvent } from "../auth";
import {
  AVATAR_CONTENT_TYPE,
  AVATAR_MAX_BYTES,
  AVATAR_PUT_TTL_SECONDS,
  avatarObjectKey,
  s3AvatarStore,
  type AvatarStore,
} from "../avatars";
import { badRequest, json, type ApiResult } from "../http";
import { dynamoStore, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

export async function handleAvatarUploadUrl(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
  now = () => Date.now(),
): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  await loadProfile(store, caller.userId);
  const key = avatarObjectKey(caller.userId, now());
  try {
    const uploadUrl = await avatars.presignPut(key, AVATAR_PUT_TTL_SECONDS);
    return json(200, {
      uploadUrl,
      key,
      contentType: AVATAR_CONTENT_TYPE,
      expiresIn: AVATAR_PUT_TTL_SECONDS,
      maxBytes: AVATAR_MAX_BYTES,
    });
  } catch {
    return badRequest("Avatar storage is not configured");
  }
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleAvatarUploadUrl(event, dynamoStore());
}
