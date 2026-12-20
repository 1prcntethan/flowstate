import type { ApiEvent } from "../auth";
import { badRequest, conflict, json, notFound, readJson, type ApiResult } from "../http";
import { MAX_MEMBERS, MAX_SQUADS, memberKey, normalizeInviteCode, squadSummary } from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleJoinSquad(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const inviteCode = normalizeInviteCode(body.inviteCode);
  if (!inviteCode) return notFound("Squad not found");

  const tables = tableNames();
  const meta = await store.queryInvite(tables.groups, inviteCode);
  if (!meta || typeof meta.groupId !== "string") return notFound("Squad not found");
  const groupId = meta.groupId;
  const existing = await store.get(tables.groups, { groupId, itemKey: memberKey(caller.userId) });
  if (existing) return json(200, squadSummary(meta, existing));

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

  const latest = await store.get(tables.groups, { groupId, itemKey: "META" });
  return json(200, squadSummary(latest ?? { ...meta, memberCount: memberCount + 1 }, { role: "member", joinedAt }));
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleJoinSquad(event, dynamoStore());
}
