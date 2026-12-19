import { callerId, type ApiEvent } from "../auth";
import { guard, json, unauthorized, type ApiResult } from "../http";
import { asProfile, emptyProfile, type Profile } from "../profile";
import { tableNames, type Store } from "../store";

export async function loadProfile(store: Store, userId: string): Promise<Profile> {
  const tables = tableNames();
  const existing = await store.get(tables.users, { userId });
  if (existing) return asProfile(userId, existing);
  const created = emptyProfile(userId);
  try {
    await store.put(tables.users, created, "userId");
    return created;
  } catch {
    const raced = await store.get(tables.users, { userId });
    return asProfile(userId, raced);
  }
}

export function requireCaller(event: ApiEvent, payload: unknown): { userId: string } | ApiResult {
  const blocked = guard(event, payload);
  if (blocked) return blocked;
  const userId = callerId(event);
  if (!userId) return unauthorized();
  return { userId };
}

export function ok(body: unknown): ApiResult {
  return json(200, body);
}
