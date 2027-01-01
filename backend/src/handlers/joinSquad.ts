import type { ApiEvent } from "../auth";
import { badRequest, conflict, json, notFound, readJson, type ApiResult } from "../http";
import {
  JOIN_FAIL_LIMIT,
  JOIN_FAIL_WINDOW_MS,
  MAX_MEMBERS,
  MAX_SQUADS,
  memberKey,
  normalizeInviteCode,
  squadSummary,
} from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

async function joinLocked(store: Store, userId: string, now: Date): Promise<boolean> {
  const profile = await store.get(tableNames().users, { userId });
  const started = typeof profile?.joinFailWindowStart === "string" ? Date.parse(profile.joinFailWindowStart) : Number.NaN;
  const count = typeof profile?.joinFailCount === "number" ? profile.joinFailCount : 0;
  return Number.isFinite(started) && now.getTime() - started < JOIN_FAIL_WINDOW_MS && count >= JOIN_FAIL_LIMIT;
}

async function recordJoinFailure(store: Store, userId: string, now: Date): Promise<void> {
  await loadProfile(store, userId);
  const profile = await store.get(tableNames().users, { userId });
  const started = typeof profile?.joinFailWindowStart === "string" ? Date.parse(profile.joinFailWindowStart) : Number.NaN;
  const inWindow = Number.isFinite(started) && now.getTime() - started < JOIN_FAIL_WINDOW_MS;
  const count = inWindow && typeof profile?.joinFailCount === "number" ? profile.joinFailCount : 0;
  await store.update(tableNames().users, { userId }, {
    joinFailCount: count + 1,
    joinFailWindowStart: inWindow && typeof profile?.joinFailWindowStart === "string" ? profile.joinFailWindowStart : now.toISOString(),
  });
}

async function clearJoinFailures(store: Store, userId: string): Promise<void> {
  const profile = await store.get(tableNames().users, { userId });
  if (!profile) return;
  if (profile.joinFailCount == null && profile.joinFailWindowStart == null) return;
  await store.update(tableNames().users, { userId }, { joinFailCount: 0, joinFailWindowStart: null });
}

export async function handleJoinSquad(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const inviteCode = normalizeInviteCode(body.inviteCode);
  if (!inviteCode) return notFound("Squad not found");

  if (await joinLocked(store, caller.userId, now())) {
    return json(429, { error: "Too many invite attempts. Try again later." });
  }

  const tables = tableNames();
  const meta = await store.queryInvite(tables.groups, inviteCode);
  if (!meta || typeof meta.groupId !== "string") {
    await recordJoinFailure(store, caller.userId, now());
    return notFound("Squad not found");
  }
  const groupId = meta.groupId;
  const existing = await store.get(tables.groups, { groupId, itemKey: memberKey(caller.userId) });
  if (existing) {
    await clearJoinFailures(store, caller.userId);
    return json(200, squadSummary(meta, existing));
  }

  const memberships = await store.queryUserGroups(tables.groups, caller.userId);
  if (memberships.length >= MAX_SQUADS) return badRequest("You can join at most 10 squads");
  const memberCount = typeof meta.memberCount === "number" ? meta.memberCount : 0;
  if (memberCount >= MAX_MEMBERS) return conflict("Squad is full");

  const joinedAt = now().toISOString();
  try {
    await store.transact([
      {
        kind: "put",
        table: tables.groups,
        item: {
          groupId,
          itemKey: memberKey(caller.userId),
          userId: caller.userId,
          role: "member",
          joinedAt,
        },
        ifNotExists: "itemKey",
      },
      {
        kind: "update",
        table: tables.groups,
        key: { groupId, itemKey: "META" },
        add: { memberCount: 1 },
        conditions: [{ op: "lt", field: "memberCount", value: MAX_MEMBERS }],
      },
    ]);
  } catch (error) {
    if (error instanceof ConditionalError) {
      const raced = await store.get(tables.groups, { groupId, itemKey: memberKey(caller.userId) });
      if (raced) {
        const latest = await store.get(tables.groups, { groupId, itemKey: "META" });
        return json(200, squadSummary(latest ?? meta, raced));
      }
      return conflict("Squad is full");
    }
    throw error;
  }

  await clearJoinFailures(store, caller.userId);
  const latest = await store.get(tables.groups, { groupId, itemKey: "META" });
  return json(200, squadSummary(latest ?? { ...meta, memberCount: memberCount + 1 }, { role: "member", joinedAt }));
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleJoinSquad(event, dynamoStore());
}
