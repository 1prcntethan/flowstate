import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Store } from "../store";
import { normalizeSubjects } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export async function handleSetSubjects(event: ApiEvent, store: Store): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const checked = normalizeSubjects(body.subjects);
  if (!checked.ok) return badRequest(checked.error);
  const profile = await loadProfile(store, caller.userId);
  await store.update(tableNames().users, { userId: caller.userId }, { subjects: checked.subjects });
  return json(200, publicProfile({ ...profile, subjects: checked.subjects }));
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleSetSubjects(event, dynamoStore());
}
