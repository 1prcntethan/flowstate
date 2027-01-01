import type { ApiEvent } from "../auth";
import { json, type ApiResult } from "../http";
import { emptyRollups } from "../rollups";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Item, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

async function listAllSessions(store: Store, userId: string): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: Item | undefined;
  do {
    const page = await store.querySessions({
      table: tableNames().sessions,
      userId,
      limit: 100,
      exclusiveStartKey: cursor,
    });
    items.push(...page.items);
    cursor = page.lastKey;
  } while (cursor);
  return items;
}

export async function deleteAllSessions(store: Store, userId: string): Promise<void> {
  const sessions = await listAllSessions(store, userId);
  const table = tableNames().sessions;
  for (let index = 0; index < sessions.length; index += 25) {
    const chunk = sessions.slice(index, index + 25);
    await store.transact(
      chunk.map((item) => ({
        kind: "delete" as const,
        table,
        key: { userId, sessionId: item.sessionId },
      })),
    );
  }
}

export async function handleDeleteSessions(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  await deleteAllSessions(store, caller.userId);
  const profile = await loadProfile(store, caller.userId);
  const reset = {
    coins: 0,
    streak: 0,
    todayKey: "",
    todayMinutes: 0,
    weekKey: "",
    weekMinutes: 0,
    lastStudiedAt: null,
    lastSessionId: null,
    lastClientSessionId: null,
    lastRankedStartedAt: null,
    lastRankedEndedAt: null,
    ...emptyRollups(),
  };
  await store.update(tableNames().users, { userId: caller.userId }, reset);
  return json(200, publicProfile({ ...profile, ...reset }));
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleDeleteSessions(event, dynamoStore());
}
