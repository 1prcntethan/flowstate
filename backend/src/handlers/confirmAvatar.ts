import type { ApiEvent } from "../auth";
import {
  AVATAR_CONTENT_TYPE,
  AVATAR_MAX_BYTES,
  ownsAvatarKey,
  s3AvatarStore,
  signedAvatarUrl,
  type AvatarStore,
} from "../avatars";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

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
  if (!ownsAvatarKey(caller.userId, key)) return badRequest("Avatar key is invalid");

  const head = await avatars.head(key);
  if (!head) return badRequest("Upload the avatar before confirming");
  const contentType = (head.contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (contentType !== AVATAR_CONTENT_TYPE) return badRequest("Avatar must be image/webp");
  if (head.contentLength == null || head.contentLength <= 0 || head.contentLength > AVATAR_MAX_BYTES) {
    return badRequest("Avatar must be at most 100 KB");
  }

  const profile = await loadProfile(store, caller.userId);
  const previous = profile.avatarKey;
  await store.update(tableNames().users, { userId: caller.userId }, { avatarKey: key });
  if (previous && previous !== key) {
    try {
      await avatars.delete(previous);
    } catch {
      // Best-effort cleanup of the previous object.
    }
  }

  const avatarUrl = await signedAvatarUrl(avatars, key);
  return json(200, {
    ...publicProfile({ ...profile, avatarKey: key }),
    avatarUrl,
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleConfirmAvatar(event, dynamoStore());
}
