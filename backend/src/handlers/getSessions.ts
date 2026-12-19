import type { ApiEvent } from "../auth";
import { badRequest, json, type ApiResult } from "../http";
import { dynamoStore, tableNames, type Item, type Store } from "../store";
import { isDayKey } from "../validate";
import { requireCaller } from "./shared";

function decodeToken(raw: string | undefined): Item | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return undefined;
    return parsed as Item;
  } catch {
    return undefined;
  }
}

function publicSession(item: Item): Item {
  const { userId: _userId, ...rest } = item;
  void _userId;
  return rest;
}

export async function handleGetSessions(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const query = event.queryStringParameters ?? {};
  const range = query.range ?? "all";
  if (range !== "all" && range !== "today") return badRequest("range must be today or all");

  let start: string | undefined;
  let end: string | undefined;
  let todayKey: string | undefined;
  if (range === "today") {
    if (query.todayKey) {
      if (!isDayKey(query.todayKey)) return badRequest("todayKey must be YYYY-MM-DD");
      todayKey = query.todayKey;
    } else if (query.todayStart && query.todayEnd) {
      if (Number.isNaN(Date.parse(query.todayStart)) || Number.isNaN(Date.parse(query.todayEnd))) {
        return badRequest("todayStart and todayEnd must be ISO timestamps");
      }
      start = `SESSION#${new Date(query.todayStart).toISOString()}`;
      end = `SESSION#${new Date(query.todayEnd).toISOString()}`;
    } else {
      return badRequest("range=today needs todayKey or todayStart and todayEnd");
    }
  }

  const limitRaw = query.limit ? Number(query.limit) : 50;
  const limit = Number.isInteger(limitRaw) ? Math.min(100, Math.max(1, limitRaw)) : 50;
  const collected: Item[] = [];
  let cursor = decodeToken(query.nextToken);
  do {
    const page = await store.querySessions({
      table: tableNames().sessions,
      userId: caller.userId,
      start,
      end,
      limit: todayKey ? 100 : limit,
      exclusiveStartKey: cursor,
    });
    for (const item of page.items) {
      if (!todayKey || item.todayKey === todayKey) collected.push(item);
      if (collected.length >= limit) break;
    }
    cursor = page.lastKey;
  } while (todayKey && collected.length < limit && cursor);

  const last = collected[collected.length - 1];
  const nextToken =
    collected.length >= limit && last
      ? Buffer.from(JSON.stringify({ userId: caller.userId, sessionId: last.sessionId })).toString("base64url")
      : null;

  return json(200, {
    sessions: collected.slice(0, limit).map(publicSession),
    nextToken,
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleGetSessions(event, dynamoStore());
}
