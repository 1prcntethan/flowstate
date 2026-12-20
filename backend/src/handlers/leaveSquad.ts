import type { ApiEvent } from "../auth";
import { json, notFound, type ApiResult } from "../http";
import { memberKey } from "../social";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleLeaveSquad(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const squadId = event.pathParameters?.squadId?.trim();
  if (!squadId) return notFound("Squad not found");

  const tables = tableNames();
  const membership = await store.get(tables.groups, { groupId: squadId, itemKey: memberKey(caller.userId) });
  if (!membership) return notFound("Squad membership not found");
  const meta = await store.get(tables.groups, { groupId: squadId, itemKey: "META" });
  const memberCount = typeof meta?.memberCount === "number" ? meta.memberCount : 1;

  try {
    if (!meta || memberCount <= 1) {
      await store.transact([
        {
          kind: "delete",
          table: tables.groups,
          key: { groupId: squadId, itemKey: memberKey(caller.userId) },
          ifExists: "itemKey",
        },
        {
          kind: "delete",
          table: tables.groups,
          key: { groupId: squadId, itemKey: "META" },
          ifExists: "itemKey",
        },
      ]);
    } else {
      await store.transact([
        {
          kind: "delete",
          table: tables.groups,
          key: { groupId: squadId, itemKey: memberKey(caller.userId) },
          ifExists: "itemKey",
        },
        {
          kind: "update",
          table: tables.groups,
          key: { groupId: squadId, itemKey: "META" },
          add: { memberCount: -1 },
          conditions: [{ op: "gt", field: "memberCount", value: 1 }],
        },
      ]);
    }
  } catch (error) {
    if (error instanceof ConditionalError) {
      const still = await store.get(tables.groups, { groupId: squadId, itemKey: memberKey(caller.userId) });
      if (!still) return json(200, { squadId, left: true });
    }
    throw error;
  }
  return json(200, { squadId, left: true });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleLeaveSquad(event, dynamoStore());
}
