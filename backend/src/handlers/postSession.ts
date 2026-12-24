import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { applySessionRollups } from "../rollups";
import { pointsFromScore } from "../scoring";
import { nextStreak } from "../streak";
import { applySession, normalizeSession } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export async function handlePostSession(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const checked = normalizeSession(parsed.value);
  if (!checked.ok) return badRequest(checked.error);

  const coinsDelta = pointsFromScore(checked.session.onTaskPercent, checked.session.durationMinutes);
  const sessionInput = { ...checked.session, coinsDelta };
  const profile = await loadProfile(store, caller.userId);
  const rolled = applySession(profile, sessionInput);
  if (!rolled.ok) return badRequest(rolled.error);
  const rollups = applySessionRollups(profile, sessionInput);
  const newStreak = nextStreak(profile, sessionInput.todayKey);

  const stamp = sessionInput.endedAt ?? now().toISOString();
  const sessionId = `SESSION#${stamp}`;
  const tables = tableNames();
  const existing = await store.get(tables.sessions, { userId: caller.userId, sessionId });
  if (existing) {
    return json(200, {
      session: (({ userId: _userId, ...session }) => session)(existing),
      profile: publicProfile(profile, sessionInput.todayKey, sessionInput.weekKey),
      duplicate: true,
    });
  }

  const item: Record<string, unknown> = {
    userId: caller.userId,
    sessionId,
    durationMinutes: sessionInput.durationMinutes,
    subject: sessionInput.subject,
    subjects: sessionInput.subjects,
    onTaskPercent: sessionInput.onTaskPercent,
    coinsDelta,
    newStreak,
    todayKey: sessionInput.todayKey,
    weekKey: sessionInput.weekKey,
  };
  if (sessionInput.completedTodosCount != null) item.completedTodosCount = sessionInput.completedTodosCount;
  if (sessionInput.startedAt) item.startedAt = sessionInput.startedAt;
  if (sessionInput.endedAt) item.endedAt = sessionInput.endedAt;
  if (sessionInput.clientSessionId) item.clientSessionId = sessionInput.clientSessionId;
  if (sessionInput.todos) item.todos = sessionInput.todos;

  const profileUpdate: Record<string, unknown> = {
    coins: rolled.coins,
    streak: newStreak,
    todayKey: sessionInput.todayKey,
    todayMinutes: rolled.todayMinutes,
    weekKey: sessionInput.weekKey,
    weekMinutes: rolled.weekMinutes,
    lastStudiedAt: stamp,
    dailyRollup: rollups.dailyRollup,
    recentSubjects: rollups.recentSubjects,
    subjectDaily: rollups.subjectDaily,
  };
  if (sessionInput.todos) profileUpdate.todos = sessionInput.todos;

  try {
    await store.transact([
      { kind: "put", table: tables.sessions, item, ifNotExists: "sessionId" },
      {
        kind: "update",
        table: tables.users,
        key: { userId: caller.userId },
        values: profileUpdate,
      },
    ]);
  } catch (error) {
    if (error instanceof ConditionalError) {
      const current = await loadProfile(store, caller.userId);
      const saved = await store.get(tables.sessions, { userId: caller.userId, sessionId });
      return json(200, {
        session: saved ? (({ userId: _userId, ...session }) => session)(saved) : item,
        profile: publicProfile(current, sessionInput.todayKey, sessionInput.weekKey),
        duplicate: true,
      });
    }
    throw error;
  }

  const { userId: _userId, ...session } = item;
  void _userId;
  return json(200, {
    session,
    profile: publicProfile({
      ...profile,
      ...profileUpdate,
      todos: sessionInput.todos ?? profile.todos,
    }),
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handlePostSession(event, dynamoStore());
}
