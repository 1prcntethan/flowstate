import type { ApiEvent } from "../auth";
import { badRequest, json, readJson, type ApiResult } from "../http";
import { publicProfile } from "../profile";
import { ConditionalError, dynamoStore, tableNames, type Item, type Store } from "../store";
import { applySessionRollups } from "../rollups";
import { pointsFromScore, pointsFromUntracked } from "../scoring";
import { nextStreak } from "../streak";
import { applySession, normalizeSession, overlapsInterval, rankingMinutes, sessionIsLate } from "../validate";
import { loadProfile, requireCaller } from "./shared";

const MAX_SESSION_MS = (24 * 60 + 2) * 60_000;

function sessionWasRanked(item: Item): boolean {
  if (item.ranked === true) return true;
  if (item.ranked === false) return false;
  return item.trackingEnabled === true && item.noData !== true;
}

async function findSessionByClientSessionId(
  store: Store,
  userId: string,
  clientSessionId: string,
): Promise<Item | undefined> {
  const tables = tableNames();
  let cursor: Item | undefined;
  do {
    const page = await store.querySessions({
      table: tables.sessions,
      userId,
      limit: 100,
      exclusiveStartKey: cursor,
    });
    const match = page.items.find((item) => item.clientSessionId === clientSessionId);
    if (match) return match;
    cursor = page.lastKey;
  } while (cursor);
  return undefined;
}

async function overlapsRankedSession(
  store: Store,
  userId: string,
  startedAt: string,
  endedAt: string,
): Promise<boolean> {
  const tables = tableNames();
  const start = `SESSION#${startedAt}`;
  const end = `SESSION#${new Date(Date.parse(endedAt) + MAX_SESSION_MS).toISOString()}`;
  let cursor: Item | undefined;
  do {
    const page = await store.querySessions({
      table: tables.sessions,
      userId,
      start,
      end,
      limit: 100,
      exclusiveStartKey: cursor,
    });
    for (const item of page.items) {
      if (!sessionWasRanked(item)) continue;
      if (overlapsInterval(startedAt, endedAt, item.startedAt, item.endedAt)) return true;
    }
    cursor = page.lastKey;
  } while (cursor);
  return false;
}

export async function handlePostSession(event: ApiEvent, store: Store, now = () => new Date()): Promise<ApiResult> {
  const parsed = readJson(event);
  if (!parsed.ok) return badRequest(parsed.error);
  const caller = requireCaller(event, parsed.value);
  if (!("userId" in caller)) return caller;
  const checked = normalizeSession(parsed.value, now());
  if (!checked.ok) return badRequest(checked.error);

  const noData = checked.session.noData && checked.session.trackingEnabled;
  const late = sessionIsLate(checked.session.startedAt, now());
  const coinsDelta = late || noData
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
  if (sessionInput.clientSessionId) {
    const prior = await findSessionByClientSessionId(store, caller.userId, sessionInput.clientSessionId);
    if (prior) {
      const current = await loadProfile(store, caller.userId);
      return json(200, {
        session: (({ userId: _userId, ...session }) => session)(prior),
        profile: publicProfile(current, sessionInput.todayKey, sessionInput.weekKey),
        duplicate: true,
      });
    }
  }

  const skipRanking =
    late ||
    overlapsInterval(
      sessionInput.startedAt,
      sessionInput.endedAt,
      stored?.lastRankedStartedAt,
      stored?.lastRankedEndedAt,
    ) ||
    (await overlapsRankedSession(store, caller.userId, sessionInput.startedAt, sessionInput.endedAt));
  const rankedInput = { ...sessionInput, skipRanking };
  const rolled = late
    ? { ok: true as const, coins: profile.coins, todayMinutes: profile.todayMinutes, weekMinutes: profile.weekMinutes }
    : applySession(profile, rankedInput);
  if (!rolled.ok) return badRequest(rolled.error);
  const rollups = late
    ? {
        dailyRollup: profile.dailyRollup,
        recentSubjects: profile.recentSubjects,
        subjectDaily: profile.subjectDaily,
      }
    : applySessionRollups(profile, rankedInput);
  const newStreak = late || noData ? profile.streak : nextStreak(profile, sessionInput.todayKey);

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
    ranked: rankingMinutes(sessionInput, skipRanking) > 0,
  };
  if (sessionInput.completedTodosCount != null) item.completedTodosCount = sessionInput.completedTodosCount;
  if (sessionInput.startedAt) item.startedAt = sessionInput.startedAt;
  if (sessionInput.endedAt) item.endedAt = sessionInput.endedAt;
  if (sessionInput.clientSessionId) item.clientSessionId = sessionInput.clientSessionId;
  if (sessionInput.todos) item.todos = sessionInput.todos;

  const profileUpdate: Record<string, unknown> = late
    ? {
        lastSessionId: sessionId,
      }
    : {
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
  if (!late && sessionInput.todos) profileUpdate.todos = sessionInput.todos;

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
        profile: publicProfile(current, late ? undefined : sessionInput.todayKey, late ? undefined : sessionInput.weekKey),
        duplicate: true,
      });
    }
    throw error;
  }

  const { userId: _userId, ...session } = item;
  void _userId;
  return json(200, {
    session,
    profile: publicProfile(
      {
        ...profile,
        ...profileUpdate,
        todos: late ? profile.todos : (sessionInput.todos ?? profile.todos),
      },
      late ? undefined : sessionInput.todayKey,
      late ? undefined : sessionInput.weekKey,
    ),
  });
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  return handlePostSession(event, dynamoStore());
}
