import type { ApiEvent } from "../auth";
import { badRequest, forbidden, json, notFound, readJson, type ApiResult } from "../http";
import { REPORT_LIMIT, REPORT_WINDOW_MS, normalizeReportNote, normalizeReportReason, reportKey } from "../moderation";
import { memberKey, pathUsername, resolveUsername } from "../social";
import { dynamoStore, tableNames, type Store } from "../store";
import { loadProfile, requireCaller } from "./shared";

export async function handleReportUser(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const body = parsed.value && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : {};
  const username = pathUsername(typeof body.username === "string" ? body.username : undefined);
  if (!username) return notFound("User not found");
  const reason = normalizeReportReason(body.reason);
  if (!reason) return badRequest("Reason must be spam, harassment, impersonation, or other");
  const note = normalizeReportNote(body.note);
  if (!note.ok) return badRequest(note.error);
  const squadId = typeof body.squadId === "string" ? body.squadId.trim() : "";

  const targetId = await resolveUsername(store, username);
  if (!targetId) return notFound("User not found");
  if (targetId === caller.userId) return badRequest("You cannot report yourself");

  const tables = tableNames();
  if (squadId) {
    const squad = await store.get(tables.groups, { groupId: squadId, itemKey: "META" });
    if (!squad) return notFound("Squad not found");
    const reporterMember = await store.get(tables.groups, { groupId: squadId, itemKey: memberKey(caller.userId) });
    if (!reporterMember) return forbidden("You are not a member of this squad");
    const targetMember = await store.get(tables.groups, { groupId: squadId, itemKey: memberKey(targetId) });
    if (!targetMember) return notFound("User not found");
  }

  const key = { reporterId: caller.userId, reportKey: reportKey(targetId, squadId || undefined) };
  const existing = await store.get(tables.reports, key);
  if (existing) return json(200, { reported: true, duplicate: true });

  await loadProfile(store, caller.userId);
  const profile = await store.get(tables.users, { userId: caller.userId });
  const started = typeof profile?.reportWindowStart === "string" ? Date.parse(profile.reportWindowStart) : Number.NaN;
  const inWindow = Number.isFinite(started) && now().getTime() - started < REPORT_WINDOW_MS;
  const count = inWindow && typeof profile?.reportCount === "number" ? profile.reportCount : 0;
  if (count >= REPORT_LIMIT) return json(429, { error: "Too many reports. Try again later." });

  const createdAt = now().toISOString();
  await store.put(tables.reports, {
    reporterId: caller.userId,
    reportKey: key.reportKey,
    targetUserId: targetId,
    reason,
    createdAt,
    ...(note.note ? { note: note.note } : {}),
    ...(squadId ? { squadId } : {}),
  });
  await store.update(tables.users, { userId: caller.userId }, {
    reportCount: count + 1,
    reportWindowStart: inWindow && typeof profile?.reportWindowStart === "string" ? profile.reportWindowStart : createdAt,
  });
  return json(200, { reported: true });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handleReportUser(event, dynamoStore());
}
