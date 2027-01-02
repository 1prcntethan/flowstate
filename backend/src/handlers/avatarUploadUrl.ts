import type { ApiEvent } from "../auth";
import {
  AVATAR_CONTENT_TYPE,
  AVATAR_MAX_BYTES,
  AVATAR_PUT_TTL_SECONDS,
  avatarPendingKey,
  s3AvatarStore,
  type AvatarStore,
} from "../avatars";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { dynamoStore, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

function readContentLength(value: unknown): { present: boolean; length: number | null } {
  if (!value || typeof value !== "object") return { present: false, length: null };
  if (!("contentLength" in (value as Record<string, unknown>))) return { present: false, length: null };
  const contentLength = (value as Record<string, unknown>).contentLength;
  if (typeof contentLength !== "number" || !Number.isInteger(contentLength)) return { present: true, length: null };
  return { present: true, length: contentLength };
}

export async function handleAvatarUploadUrl(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
  now = () => Date.now(),
): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const declared = readContentLength(parsed.value);
  if (declared.present && (declared.length == null || declared.length <= 0 || declared.length > AVATAR_MAX_BYTES)) {
    return badRequest("Avatar must be at most 100 KB");
  }
  await loadProfile(store, caller.userId);
  const key = avatarPendingKey(caller.userId, now());
  try {
    const uploadUrl = await avatars.presignPut(key, declared.length, AVATAR_PUT_TTL_SECONDS);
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
