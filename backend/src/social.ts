import { randomInt, randomUUID } from "node:crypto";
import type { ApiEvent } from "./auth";
import { asProfile, type Profile } from "./profile";
import { publicRollups, type DailyRollup, type SubjectDaily } from "./rollups";
import { visibleStreak } from "./streak";
import { tableNames, type Store } from "./store";
import { isDayKey, isWeekKey } from "./validate";

export const MAX_FOLLOWING = 100;
export const MAX_SQUADS = 10;
export const MAX_MEMBERS = 20;
const USERNAME = /^[a-z0-9_.]{3,20}$/;
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type LeaderboardRow = {
  username: string | null;
  todayMinutes: number;
  weekMinutes: number;
  streak: number;
  studiedToday: boolean;
  lastStudiedAt: string | null;
  isSelf: boolean;
  dailyRollup: DailyRollup;
  recentSubjects: string[];
  subjectMinutes: Record<string, number>;
  subjectDaily: SubjectDaily;
  avatarUrl: string | null;
};

export function pathUsername(raw: string | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const username = decoded.trim().toLowerCase();
  return USERNAME.test(username) ? username : null;
}

export function readPeriodKeys(
  event: ApiEvent,
): { ok: true; todayKey?: string; weekKey?: string } | { ok: false; error: string } {
  const todayKey = event.queryStringParameters?.todayKey;
  const weekKey = event.queryStringParameters?.weekKey;
  if (todayKey && !isDayKey(todayKey)) return { ok: false, error: "todayKey must be YYYY-MM-DD" };
  if (weekKey && !isWeekKey(weekKey)) return { ok: false, error: "weekKey must be YYYY-Www" };
  return { ok: true, todayKey, weekKey };
}

export function freshMinutes(profile: Profile, todayKey?: string, weekKey?: string): { todayMinutes: number; weekMinutes: number } {
  return {
    todayMinutes: todayKey && todayKey > profile.todayKey ? 0 : profile.todayMinutes,
    weekMinutes: weekKey && weekKey > profile.weekKey ? 0 : profile.weekMinutes,
  };
}

export function leaderboardRow(
  profile: Profile,
  callerId: string,
  todayKey?: string,
  weekKey?: string,
): LeaderboardRow {
  const minutes = freshMinutes(profile, todayKey, weekKey);
  const rollups = publicRollups(profile, todayKey);
  return {
    username: profile.username,
    todayMinutes: minutes.todayMinutes,
    weekMinutes: minutes.weekMinutes,
    streak: visibleStreak(profile, todayKey),
    studiedToday: minutes.todayMinutes > 0,
    lastStudiedAt: profile.lastStudiedAt,
    isSelf: profile.userId === callerId,
    dailyRollup: rollups.dailyRollup,
    recentSubjects: rollups.recentSubjects,
    subjectMinutes: rollups.subjectMinutes,
    subjectDaily: rollups.subjectDaily,
    avatarUrl: null,
  };
}

export function sortLeaderboard(rows: LeaderboardRow[]): LeaderboardRow[] {
  return [...rows].sort((left, right) => {
    if (right.weekMinutes !== left.weekMinutes) return right.weekMinutes - left.weekMinutes;
    if (right.todayMinutes !== left.todayMinutes) return right.todayMinutes - left.todayMinutes;
    return String(left.username ?? "").localeCompare(String(right.username ?? ""));
  });
}

export async function resolveUsername(store: Store, username: string): Promise<string | null> {
  const row = await store.get(tableNames().usernames, { username });
  return typeof row?.userId === "string" && row.userId ? row.userId : null;
}

export async function loadProfiles(store: Store, userIds: string[]): Promise<Profile[]> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return [];
  const items = await store.batchGet(
    tableNames().users,
    unique.map((userId) => ({ userId })),
  );
  const byId = new Map(items.map((item) => [String(item.userId), item]));
  return unique.flatMap((userId) => {
    const item = byId.get(userId);
    return item ? [asProfile(userId, item)] : [];
  });
}

export function normalizeSquadName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Squad name must be a string" };
  const name = raw.trim();
  if (name.length < 2 || name.length > 40) return { ok: false, error: "Squad name must be 2-40 characters" };
  return { ok: true, name };
}

export const INVITE_CODE_LENGTH = 8;
export const JOIN_FAIL_LIMIT = 10;
export const JOIN_FAIL_WINDOW_MS = 60 * 60 * 1000;

export function normalizeInviteCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return /^FLOW-[A-Z2-9]{4}(?:[A-Z2-9]{4})?$/.test(code) ? code : null;
}

export function newGroupId(): string {
  return randomUUID();
}

export function newInviteCode(): string {
  let suffix = "";
  for (let index = 0; index < INVITE_CODE_LENGTH; index += 1) {
    suffix += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  }
  return `FLOW-${suffix}`;
}

export function memberKey(userId: string): string {
  return `MEMBER#${userId}`;
}

export function squadSummary(meta: Record<string, unknown>, membership?: Record<string, unknown>) {
  return {
    squadId: String(meta.groupId),
    name: String(meta.name ?? ""),
    inviteCode: String(meta.inviteCode ?? ""),
    memberCount: typeof meta.memberCount === "number" ? meta.memberCount : 0,
    role: typeof membership?.role === "string" ? membership.role : "member",
    joinedAt: typeof membership?.joinedAt === "string" ? membership.joinedAt : null,
  };
}
