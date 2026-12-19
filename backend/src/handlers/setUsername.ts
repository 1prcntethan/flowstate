import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Store, type TransactItem } from "../store";
import { normalizeUsername } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export async function handleSetUsername(event: ApiEvent, store: Store): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const checked = normalizeUsername(body.username);
  if (!checked.ok) return badRequest(checked.error);

  const profile = await loadProfile(store, caller.userId);
  if (profile.username === checked.username) return json(200, publicProfile({ ...profile, username: checked.username }));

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
      values: { username: checked.username },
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
  return json(200, publicProfile({ ...profile, username: checked.username }));
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleSetUsername(event, dynamoStore());
}
