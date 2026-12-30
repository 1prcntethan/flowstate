import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Store } from "../store";
import { applySessionRollups } from "../rollups";
import { pointsFromScore, pointsFromUntracked } from "../scoring";
import { nextStreak } from "../streak";
import { applySession, normalizeSession, overlapsInterval, rankingMinutes } from "../validate";
import { loadProfile, requireCaller } from "./shared";

export async function handlePostSession(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const checked = normalizeSession(parsed.value, now());
  if (!checked.ok) return badRequest(checked.error);

  const noData = checked.session.noData && checked.session.trackingEnabled;
  const coinsDelta = noData
    ? 0
    : checked.session.trackingEnabled
      ? pointsFromScore(checked.session.onTaskPercent, checked.session.durationMinutes)
      : pointsFromUntracked(checked.session.durationMinutes);
  const sessionInput = { ...checked.session, coinsDelta, noData };
  const profile = await loadProfile(store, caller.userId);
  const tables = tableNames();
  const stored = await store.get(tables.users, { userId: caller.userId });
  const stamp = sessionInput.endedAt;
  const sessionId = `SESSION#${stamp}`;
  const existing = await store.get(tables.sessions, { userId: caller.userId, sessionId });
  if (existing) {
    const current = await loadProfile(store, caller.userId);
    return json(200, {
      session: (({ userId: _userId, ...session }) => session)(existing),
      profile: publicProfile(current, sessionInput.todayKey, sessionInput.weekKey),
      duplicate: true,
    });
  }
  if (
    sessionInput.clientSessionId &&
    typeof stored?.lastClientSessionId === "string" &&
    stored.lastClientSessionId === sessionInput.clientSessionId
  ) {
    const current = await loadProfile(store, caller.userId);
    const priorId = typeof stored.lastSessionId === "string" ? stored.lastSessionId : "";
    const prior = priorId ? await store.get(tables.sessions, { userId: caller.userId, sessionId: priorId }) : undefined;
    return json(200, {
      session: prior ? (({ userId: _userId, ...session }) => session)(prior) : { clientSessionId: sessionInput.clientSessionId },
      profile: publicProfile(current, sessionInput.todayKey, sessionInput.weekKey),
      duplicate: true,
    });
  }

  const skipRanking = overlapsInterval(
    sessionInput.startedAt,
    sessionInput.endedAt,
    stored?.lastRankedStartedAt,
    stored?.lastRankedEndedAt,
  );
  const rankedInput = { ...sessionInput, skipRanking };
  const rolled = applySession(profile, rankedInput);
  if (!rolled.ok) return badRequest(rolled.error);
  const rollups = applySessionRollups(profile, rankedInput);
  const newStreak = noData ? profile.streak : nextStreak(profile, sessionInput.todayKey);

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
    trackingEnabled: sessionInput.trackingEnabled,
    noData: sessionInput.noData,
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
    lastSessionId: sessionId,
    dailyRollup: rollups.dailyRollup,
    recentSubjects: rollups.recentSubjects,
    subjectDaily: rollups.subjectDaily,
  };
  if (sessionInput.clientSessionId) profileUpdate.lastClientSessionId = sessionInput.clientSessionId;
  if (rankingMinutes(sessionInput, skipRanking) > 0) {
    profileUpdate.lastRankedStartedAt = sessionInput.startedAt;
    profileUpdate.lastRankedEndedAt = sessionInput.endedAt;
  }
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
