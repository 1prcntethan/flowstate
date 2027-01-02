import type { ApiEvent } from "../auth";
import {
  AVATAR_CONTENT_TYPE,
  AVATAR_MAX_BYTES,
  confirmedAvatarKey,
  ownsAvatarKey,
  ownsPendingAvatarKey,
  s3AvatarStore,
  signedAvatarUrl,
  type AvatarStore,
} from "../avatars";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

async function rejectUpload(avatars: AvatarStore, key: string, error: string): Promise<ApiResult> {
  try {
    await avatars.delete(key);
  } catch {
    // Best-effort cleanup of a rejected pending object.
  }
  return badRequest(error);
}

export async function handleConfirmAvatar(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const key = body.key;
  const pending = ownsPendingAvatarKey(caller.userId, key);
  const legacy = ownsAvatarKey(caller.userId, key);
  if (!pending && !legacy) return badRequest("Avatar key is invalid");

  const head = await avatars.head(key);
  if (!head) return badRequest("Upload the avatar before confirming");
  const contentType = (head.contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (contentType !== AVATAR_CONTENT_TYPE) {
    return pending ? rejectUpload(avatars, key, "Avatar must be image/webp") : badRequest("Avatar must be image/webp");
  }
  if (head.contentLength == null || head.contentLength <= 0 || head.contentLength > AVATAR_MAX_BYTES) {
    return pending
      ? rejectUpload(avatars, key, "Avatar must be at most 100 KB")
      : badRequest("Avatar must be at most 100 KB");
  }

  const avatarKey = pending ? confirmedAvatarKey(key) : key;
  if (pending) {
    try {
      await avatars.copy(key, avatarKey);
    } catch {
      return badRequest("Could not save the avatar");
    }
  }

  const profile = await loadProfile(store, caller.userId);
  const previous = profile.avatarKey;
  await store.update(tableNames().users, { userId: caller.userId }, { avatarKey });
  if (pending) {
    try {
      await avatars.delete(key);
    } catch {
      // Pending objects expire after one day if this delete fails.
    }
  }
  if (previous && previous !== avatarKey) {
    try {
      await avatars.delete(previous);
    } catch {
      // Best-effort cleanup of the previous object.
    }
  }

  const avatarUrl = await signedAvatarUrl(avatars, avatarKey);
  return json(200, {
    ...publicProfile({ ...profile, avatarKey }),
    avatarUrl,
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleConfirmAvatar(event, dynamoStore());
}
