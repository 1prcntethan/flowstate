export const USERNAME_HELP =
  "3–20 characters: lowercase letters, numbers, underscore, or dot.";

export const RESERVED_USERNAMES = new Set([
  "admin",
  "flowstate",
  "support",
  "me",
  "system",
  "mod",
  "root",
]);

const USERNAME_PATTERN = /^[a-z0-9_.]{3,20}$/;
const INVITE_PATTERN = /^FLOW-[A-Z2-9]{4}(?:[A-Z2-9]{4})?$/;
export type DayBucket = {
  minutes: number;
  sessions: number;
  focusSum: number;
  gradeSum: number;
};

export type DailyRollup = Record<string, DayBucket>;
export type SubjectDaily = Record<string, Record<string, number>>;

export type PublicProfile = {
  username: string | null;
  streak: number;
  todayMinutes: number;
  weekMinutes: number;
  lastStudiedAt: string | null;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  followsYou: boolean;
  isSelf: boolean;
  isBlocked: boolean;
  dailyRollup: DailyRollup;
  recentSubjects: string[];
  subjectMinutes: Record<string, number>;
  subjectDaily: SubjectDaily;
  avatarUrl: string | null;
};

export type LeaderboardEntry = {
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

export type FollowerEntry = LeaderboardEntry & { isFollowing: boolean };

export type RankedLeaderboardEntry = LeaderboardEntry & { rank: number };

export type SquadSummary = {
  squadId: string;
  name: string;
  inviteCode: string;
  memberCount: number;
  role: string;
  joinedAt: string | null;
};

export type SquadBoard = {
  squadId: string;
  name: string;
  inviteCode: string;
  memberCount: number;
};

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asCount(value: unknown): number {
  const number = asFiniteNumber(value);
  return number === null ? 0 : Math.max(0, Math.round(number));
}

function asUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const username = normalizeUsernameInput(value);
  return USERNAME_PATTERN.test(username) ? username : null;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function readDailyRollup(value: unknown): DailyRollup {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: DailyRollup = {};
  for (const [day, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!DAY_KEY.test(day) || !raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    out[day] = {
      minutes: asCount(row.minutes),
      sessions: asCount(row.sessions),
      focusSum: Math.max(0, asFiniteNumber(row.focusSum) ?? 0),
      gradeSum: Math.max(0, asFiniteNumber(row.gradeSum) ?? 0),
    };
  }
  return out;
}

export function readAvatarUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  return url.startsWith("https://") ? url : null;
}

export function readRecentSubjects(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const subjects: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const subject = item.trim();
    if (!subject || subject.length > 60 || seen.has(subject)) continue;
    seen.add(subject);
    subjects.push(subject);
    if (subjects.length >= 5) break;
  }
  return subjects;
}

export function readSubjectDaily(value: unknown): SubjectDaily {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: SubjectDaily = {};
  for (const [day, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!DAY_KEY.test(day) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const subjects: Record<string, number> = {};
    for (const [subject, minutes] of Object.entries(raw as Record<string, unknown>)) {
      const name = subject.trim();
      if (!name || name.length > 60) continue;
      const amount = Math.max(0, asFiniteNumber(minutes) ?? 0);
      if (amount > 0) subjects[name] = amount;
    }
    if (Object.keys(subjects).length > 0) out[day] = subjects;
  }
  return out;
}

export function readSubjectMinutes(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const totals = new Map<string, number>();
  for (const [subject, minutes] of Object.entries(value as Record<string, unknown>)) {
    const name = subject.trim();
    if (!name || name.length > 60) continue;
    const amount = Math.max(0, asFiniteNumber(minutes) ?? 0);
    if (amount > 0) totals.set(name, amount);
  }
  return Object.fromEntries(
    [...totals.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 20),
  );
}

export function normalizeUsernameInput(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function validateUsername(
  raw: string,
): { ok: true; username: string } | { ok: false; error: string } {
  const username = normalizeUsernameInput(raw);
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, error: `Username must be ${USERNAME_HELP}` };
  }
  if (RESERVED_USERNAMES.has(username)) {
    return { ok: false, error: "Username is reserved" };
  }
  return { ok: true, username };
}

export function usernameClaimError(error: string): string {
  const trimmed = error.trim();
  if (!trimmed) return "Could not claim that username.";
  if (/already taken/i.test(trimmed) || /\b409\b/.test(trimmed)) {
    return "That username is already taken.";
  }
  if (/reserved/i.test(trimmed)) return "That username is reserved.";
  return trimmed;
}

export function normalizeInviteCode(raw: string): string | null {
  const compact = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!compact) return null;
  if (/^FLOW[A-Z2-9]{4}(?:[A-Z2-9]{4})?$/.test(compact)) return `FLOW-${compact.slice(4)}`;
  return INVITE_PATTERN.test(compact) ? compact : null;
}

export function formatFocusDuration(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalMinutes) ? totalMinutes : 0));
  if (safe < 60) return `${safe}m`;
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function displayHandle(username: string | null): string {
  return username ? `@${username}` : "No username";
}

export function apiStatusMessage(error: string | undefined): string {
  const message = (error ?? "").trim();
  if (!message) return "Something went wrong. Try again.";
  if (/not configured/i.test(message)) {
    return "The FlowState API is not configured. Add FLOWSTATE_API_URL, FLOWSTATE_COGNITO_USER_POOL_ID, and FLOWSTATE_COGNITO_CLIENT_ID to .env.";
  }
  if (/could not reach/i.test(message) || /offline/i.test(message) || /network/i.test(message)) {
    return "Could not reach the FlowState API. Check your connection and try again.";
  }
  if (/sign in required/i.test(message)) return "Sign in required.";
  return message;
}

export function readOwnUsername(profile: Record<string, unknown> | null | undefined): string | null {
  if (!profile) return null;
  return asUsername(profile.username);
}

export function readPublicProfile(value: unknown): PublicProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const username = asUsername(row.username);
  if (!username && row.isSelf !== true) return null;
  return {
    username,
    streak: asCount(row.streak),
    todayMinutes: asCount(row.todayMinutes),
    weekMinutes: asCount(row.weekMinutes),
    lastStudiedAt: typeof row.lastStudiedAt === "string" ? row.lastStudiedAt : null,
    followerCount: asCount(row.followerCount),
    followingCount: asCount(row.followingCount),
    isFollowing: row.isFollowing === true,
    followsYou: row.followsYou === true,
    isSelf: row.isSelf === true,
    isBlocked: row.isBlocked === true,
    dailyRollup: readDailyRollup(row.dailyRollup),
    recentSubjects: readRecentSubjects(row.recentSubjects),
    subjectMinutes: readSubjectMinutes(row.subjectMinutes),
    subjectDaily: readSubjectDaily(row.subjectDaily),
    avatarUrl: readAvatarUrl(row.avatarUrl),
  };
}

export function readLeaderboardEntry(value: unknown): LeaderboardEntry | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const username = asUsername(row.username);
  const isSelf = row.isSelf === true;
  if (!username && !isSelf) return null;
  const todayMinutes = asCount(row.todayMinutes);
  return {
    username,
    todayMinutes,
    weekMinutes: asCount(row.weekMinutes),
    streak: asCount(row.streak),
    studiedToday: row.studiedToday === true || todayMinutes > 0,
    lastStudiedAt: typeof row.lastStudiedAt === "string" ? row.lastStudiedAt : null,
    isSelf,
    dailyRollup: readDailyRollup(row.dailyRollup),
    recentSubjects: readRecentSubjects(row.recentSubjects),
    subjectMinutes: readSubjectMinutes(row.subjectMinutes),
    subjectDaily: readSubjectDaily(row.subjectDaily),
    avatarUrl: readAvatarUrl(row.avatarUrl),
  };
}

export function readFollowerEntry(value: unknown): FollowerEntry | null {
  const row = readLeaderboardEntry(value);
  if (!row || !value || typeof value !== "object") return null;
  return { ...row, isFollowing: (value as Record<string, unknown>).isFollowing === true };
}

export function sortLeaderboard(rows: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...rows].sort((left, right) => {
    if (right.weekMinutes !== left.weekMinutes) return right.weekMinutes - left.weekMinutes;
    if (right.todayMinutes !== left.todayMinutes) return right.todayMinutes - left.todayMinutes;
    return String(left.username ?? "").localeCompare(String(right.username ?? ""));
  });
}

export function rankLeaderboard(rows: LeaderboardEntry[]): RankedLeaderboardEntry[] {
  return sortLeaderboard(rows).map((row, index) => ({ ...row, rank: index + 1 }));
}

export function followingOnlySelf(rows: LeaderboardEntry[]): boolean {
  return rows.length === 0 || rows.every((row) => row.isSelf);
}

export function readSquad(value: unknown): SquadSummary | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.squadId !== "string" || !row.squadId.trim()) return null;
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!name) return null;
  return {
    squadId: row.squadId.trim(),
    name,
    inviteCode: typeof row.inviteCode === "string" ? row.inviteCode.trim().toUpperCase() : "",
    memberCount: asCount(row.memberCount),
    role: typeof row.role === "string" && row.role ? row.role : "member",
    joinedAt: typeof row.joinedAt === "string" ? row.joinedAt : null,
  };
}

export function readSquadBoard(value: unknown): SquadBoard | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.squadId !== "string" || !row.squadId.trim()) return null;
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!name) return null;
  return {
    squadId: row.squadId.trim(),
    name,
    inviteCode: typeof row.inviteCode === "string" ? row.inviteCode.trim().toUpperCase() : "",
    memberCount: asCount(row.memberCount),
  };
}

export function validateSquadName(
  raw: string,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = raw.trim();
  if (name.length < 2 || name.length > 40) {
    return { ok: false, error: "Squad name must be 2–40 characters." };
  }
  return { ok: true, name };
}

export function memberCountLabel(count: number): string {
  return `${Math.max(0, Math.round(count))} / 20`;
}
