import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Store, type TransactItem } from "../store";
import { normalizeUsername } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export const USERNAME_CHANGE_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

export function usernameChangeBlockedUntil(changedAt: string | null, now: Date): Date | null {
  if (!changedAt) return null;
  const changed = Date.parse(changedAt);
  if (!Number.isFinite(changed)) return null;
  const available = changed + USERNAME_CHANGE_COOLDOWN_MS;
  return available > now.getTime() ? new Date(available) : null;
}

export async function handleSetUsername(
  event: ApiEvent,
  store: Store,
  now: () => Date = () => new Date(),
): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const checked = normalizeUsername(body.username);
  if (!checked.ok) return badRequest(checked.error);

  const profile = await loadProfile(store, caller.userId);
  if (profile.username === checked.username) return json(200, publicProfile({ ...profile, username: checked.username }));

  const current = now();
  if (profile.username) {
    const blockedUntil = usernameChangeBlockedUntil(profile.usernameChangedAt, current);
    if (blockedUntil) {
      return badRequest(`You can change your username again on ${blockedUntil.toISOString().slice(0, 10)}`);
    }
  }

  const tables = tableNames();
  const writes: TransactItem[] = [
    {
      kind: "put",
      table: tables.usernames,
      item: { username: checked.username, userId: caller.userId },
      ifNotExists: "username",
    },
    {
      kind: "update",
      table: tables.users,
      key: { userId: caller.userId },
      values: profile.username
        ? { username: checked.username, usernameChangedAt: current.toISOString() }
        : { username: checked.username },
    },
  ];
  if (profile.username) {
    writes.push({
      kind: "delete" as const,
      table: tables.usernames,
      key: { username: profile.username },
      userId: caller.userId,
    });
  }
  try {
    await store.transact(writes);
  } catch (error) {
    if (error instanceof ConditionalError) return json(409, { error: "Username is already taken" });
    throw error;
  }
  return json(
    200,
    publicProfile({
      ...profile,
      username: checked.username,
      usernameChangedAt: profile.username ? current.toISOString() : profile.usernameChangedAt,
    }),
  );
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleSetUsername(event, dynamoStore());
}
