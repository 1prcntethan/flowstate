import type { ApiEvent } from "../auth";
import { json, type ApiResult } from "../http";
import { squadSummary } from "../social";
import { dynamoStore, tableNames, type Store } from "../store";
import { requireCaller } from "./shared";

export async function handleListSquads(event: ApiEvent, store: Store): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const tables = tableNames();
  const memberships = await store.queryUserGroups(tables.groups, caller.userId);
  const metas = await store.batchGet(
    tables.groups,
    memberships.map((row) => ({ groupId: row.groupId, itemKey: "META" })),
  );
  const byId = new Map(metas.map((meta) => [String(meta.groupId), meta]));
  const squads = memberships.flatMap((membership) => {
    const meta = byId.get(String(membership.groupId));
    return meta ? [squadSummary(meta, membership)] : [];
  });
  return json(200, { squads });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleListSquads(event, dynamoStore());
}
