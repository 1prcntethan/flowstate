import type { ApiEvent } from "../auth";
import { s3AvatarStore, signedAvatarUrl, type AvatarStore } from "../avatars";
import { badRequest, forbidden, json, notFound, type ApiResult } from "../http";
import { leaderboardRow, loadProfiles, memberKey, readPeriodKeys, sortLeaderboard } from "../social";
import { dynamoStore, tableNames, type Store } from "../store";
import { blockedUserIds } from "./blockUser";
import { requireCaller } from "./shared";

export async function handleSquadLeaderboard(
  event: ApiEvent,
  store: Store,
  avatars: AvatarStore = s3AvatarStore(),
): Promise<ApiResult> {
  const caller = requireCaller(event, {});
  if (!("userId" in caller)) return caller;
  const keys = readPeriodKeys(event);
  if (!keys.ok) return badRequest(keys.error);
  const squadId = event.pathParameters?.squadId?.trim();
  if (!squadId) return notFound("Squad not found");

  const tables = tableNames();
  const meta = await store.get(tables.groups, { groupId: squadId, itemKey: "META" });
  if (!meta) return notFound("Squad not found");
  const membership = await store.get(tables.groups, { groupId: squadId, itemKey: memberKey(caller.userId) });
  if (!membership) return forbidden("You are not a member of this squad");

  const members = await store.queryGroupItems(tables.groups, squadId, "MEMBER#");
  const hidden = await blockedUserIds(store, caller.userId);
  const profiles = await loadProfiles(
    store,
    members.map((row) => String(row.userId)).filter((userId) => userId === caller.userId || !hidden.has(userId)),
  );
  const rows = sortLeaderboard(
    await Promise.all(
      profiles.map(async (profile) => ({
        ...leaderboardRow(profile, caller.userId, keys.todayKey, keys.weekKey),
        avatarUrl: await signedAvatarUrl(avatars, profile.avatarKey),
      })),
    ),
  );
  return json(200, {
    squad: {
      squadId,
      name: String(meta.name ?? ""),
      inviteCode: String(meta.inviteCode ?? ""),
      memberCount: typeof meta.memberCount === "number" ? meta.memberCount : members.length,
    },
    members: rows,
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleSquadLeaderboard(event, dynamoStore());
}
