import { readAvatarKey } from "./avatars";
import { visibleStreak } from "./streak";
import {
  emptyRollups,
  pruneDailyRollup,
  pruneSubjectDaily,
  readDailyRollup,
  readRecentSubjects,
  readSubjectDaily,
  type DailyRollup,
  type SubjectDaily,
} from "./rollups";

export type Profile = {
  userId: string;
  username: string | null;
  subjects: string[];
  coins: number;
  streak: number;
  todos: TodoRecord[];
  todayKey: string;
  todayMinutes: number;
  weekKey: string;
  weekMinutes: number;
  lastStudiedAt: string | null;
  followerCount: number;
  followingCount: number;
  dailyRollup: DailyRollup;
  recentSubjects: string[];
  subjectDaily: SubjectDaily;
  avatarKey: string | null;
  usernameChangedAt: string | null;
};

export type TodoRecord = {
  id: string;
  text: string;
  done: boolean;
  order: number;
  completedAt?: string;
};

export function emptyProfile(userId: string): Profile {
  return {
    userId,
    username: null,
    subjects: [],
    coins: 0,
    streak: 0,
    todos: [],
    todayKey: "",
    todayMinutes: 0,
    weekKey: "",
    weekMinutes: 0,
    lastStudiedAt: null,
    followerCount: 0,
    followingCount: 0,
    ...emptyRollups(),
    avatarKey: null,
    usernameChangedAt: null,
  };
}

export function publicProfile(profile: Profile, todayKey?: string, weekKey?: string): Profile {
  const view = { ...profile, todos: profile.todos.map((todo) => ({ ...todo })) };
  if (todayKey && todayKey > profile.todayKey) view.todayMinutes = 0;
  if (weekKey && weekKey > profile.weekKey) view.weekMinutes = 0;
  if (todayKey) {
    view.dailyRollup = pruneDailyRollup(profile.dailyRollup, todayKey);
    view.subjectDaily = pruneSubjectDaily(profile.subjectDaily, todayKey);
    view.streak = visibleStreak(profile, todayKey);
  }
  return view;
}

export function asProfile(userId: string, item: Record<string, unknown> | undefined): Profile {
  const base = emptyProfile(userId);
  if (!item) return base;
  return {
    userId,
    username: typeof item.username === "string" ? item.username : null,
    subjects: Array.isArray(item.subjects) ? item.subjects.filter((value): value is string => typeof value === "string") : [],
    coins: typeof item.coins === "number" ? item.coins : 0,
    streak: typeof item.streak === "number" ? item.streak : 0,
    todos: Array.isArray(item.todos) ? (item.todos as TodoRecord[]) : [],
    todayKey: typeof item.todayKey === "string" ? item.todayKey : "",
    todayMinutes: typeof item.todayMinutes === "number" ? item.todayMinutes : 0,
    weekKey: typeof item.weekKey === "string" ? item.weekKey : "",
    weekMinutes: typeof item.weekMinutes === "number" ? item.weekMinutes : 0,
    lastStudiedAt: typeof item.lastStudiedAt === "string" ? item.lastStudiedAt : null,
    followerCount: typeof item.followerCount === "number" ? item.followerCount : 0,
    followingCount: typeof item.followingCount === "number" ? item.followingCount : 0,
    dailyRollup: readDailyRollup(item.dailyRollup),
    recentSubjects: readRecentSubjects(item.recentSubjects),
    subjectDaily: readSubjectDaily(item.subjectDaily),
    avatarKey: readAvatarKey(item.avatarKey),
    usernameChangedAt: typeof item.usernameChangedAt === "string" ? item.usernameChangedAt : null,
  };
}
