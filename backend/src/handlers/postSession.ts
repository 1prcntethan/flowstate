import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { dynamoStore, tableNames, type Store } from "../store";
import { applySessionRollups } from "../rollups";
import { applySession, normalizeSession } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export async function handlePostSession(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const checked = normalizeSession(parsed.value);
  if (!checked.ok) return badRequest(checked.error);

  const profile = await loadProfile(store, caller.userId);
  const rolled = applySession(profile, checked.session);
  if (!rolled.ok) return badRequest(rolled.error);
  const rollups = applySessionRollups(profile, checked.session);

  const stamp = checked.session.endedAt ?? now().toISOString();
  const sessionId = `SESSION#${stamp}`;
  const tables = tableNames();
  const item: Record<string, unknown> = {
    userId: caller.userId,
    sessionId,
    durationMinutes: checked.session.durationMinutes,
    subject: checked.session.subject,
    onTaskPercent: checked.session.onTaskPercent,
    coinsDelta: checked.session.coinsDelta,
    newStreak: checked.session.newStreak,
    todayKey: checked.session.todayKey,
    weekKey: checked.session.weekKey,
  };
  if (checked.session.completedTodosCount != null) item.completedTodosCount = checked.session.completedTodosCount;
  if (checked.session.startedAt) item.startedAt = checked.session.startedAt;
  if (checked.session.endedAt) item.endedAt = checked.session.endedAt;

  await store.transact([
    { kind: "put", table: tables.sessions, item },
    {
      kind: "update",
      table: tables.users,
      key: { userId: caller.userId },
      values: {
        coins: rolled.coins,
        streak: checked.session.newStreak,
        todayKey: checked.session.todayKey,
        todayMinutes: rolled.todayMinutes,
        weekKey: checked.session.weekKey,
        weekMinutes: rolled.weekMinutes,
        lastStudiedAt: stamp,
        dailyRollup: rollups.dailyRollup,
        recentSubjects: rollups.recentSubjects,
        subjectDaily: rollups.subjectDaily,
      },
    },
  ]);

  const { userId: _userId, ...session } = item;
  void _userId;
  return json(200, {
    session,
    profile: publicProfile({
      ...profile,
      coins: rolled.coins,
      streak: checked.session.newStreak,
      todayKey: checked.session.todayKey,
      todayMinutes: rolled.todayMinutes,
      weekKey: checked.session.weekKey,
      weekMinutes: rolled.weekMinutes,
      lastStudiedAt: stamp,
      dailyRollup: rollups.dailyRollup,
      recentSubjects: rollups.recentSubjects,
      subjectDaily: rollups.subjectDaily,
    }),
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handlePostSession(event, dynamoStore());
}
