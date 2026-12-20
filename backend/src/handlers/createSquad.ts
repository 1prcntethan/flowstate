import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import {
  MAX_SQUADS,
  memberKey,
  newGroupId,
  newInviteCode,
  normalizeSquadName,
} from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleCreateSquad(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const checked = normalizeSquadName(body.name);
  if (!checked.ok) return badRequest(checked.error);

  const tables = tableNames();
  const memberships = await store.queryUserGroups(tables.groups, caller.userId);
  if (memberships.length >= MAX_SQUADS) return badRequest("You can join at most 10 squads");

  const createdAt = now().toISOString();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const groupId = newGroupId();
    const inviteCode = newInviteCode();
    if (await store.queryInvite(tables.groups, inviteCode)) continue;
    try {
      await store.transact([
        {
          kind: "put",
          table: tables.groups,
          item: {
            groupId,
            itemKey: "META",
            name: checked.name,
            inviteCode,
            ownerId: caller.userId,
            memberCount: 1,
            createdAt,
          },
          ifNotExists: "itemKey",
        },
        {
          kind: "put",
          table: tables.groups,
          item: {
            groupId,
            itemKey: memberKey(caller.userId),
            userId: caller.userId,
            role: "owner",
            joinedAt: createdAt,
          },
          ifNotExists: "itemKey",
        },
      ]);
      return json(200, { squadId: groupId, name: checked.name, inviteCode, memberCount: 1, role: "owner" });
    } catch (error) {
      if (error instanceof ConditionalError) continue;
      throw error;
    }
  }
  return json(500, { error: "Could not create a unique squad invite code" });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleCreateSquad(event, dynamoStore());
}
