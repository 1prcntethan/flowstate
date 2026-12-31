import type { TodoRecord } from "./profile";

export const RESERVED_USERNAMES = new Set(["admin", "flowstate", "support", "me", "system", "mod", "root"]);
const USERNAME = /^[a-z0-9_.]{3,20}$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_KEY = /^\d{4}-W\d{2}$/;

export function normalizeUsername(raw: unknown): { ok: true; username: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Username must be a string" };
  const username = raw.trim().toLowerCase();
  if (!USERNAME.test(username)) {
    return { ok: false, error: "Username must be 3-20 characters: lowercase letters, numbers, underscore, or dot" };
  }
  if (RESERVED_USERNAMES.has(username)) return { ok: false, error: "Username is reserved" };
  return { ok: true, username };
}

export function splitSubjectLabels(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const seen = new Set<string>();
  const subjects: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    for (const part of item.split(",")) {
      const subject = part.trim();
      if (!subject || seen.has(subject)) continue;
      seen.add(subject);
      subjects.push(subject);
    }
  }
  return subjects;
}

export function normalizeSubjects(raw: unknown): { ok: true; subjects: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Subjects must be an array" };
  if (raw.length > 30) return { ok: false, error: "At most 30 subjects" };
  const subjects: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "Each subject must be a string" };
    const subject = item.trim();
    if (!subject) return { ok: false, error: "Subjects must be non-empty" };
    if (subject.length > 60) return { ok: false, error: "Each subject must be at most 60 characters" };
    if (seen.has(subject)) return { ok: false, error: "Subjects must be unique" };
    seen.add(subject);
    subjects.push(subject);
  }
  return { ok: true, subjects };
}

export function normalizeTodos(raw: unknown): { ok: true; todos: TodoRecord[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Todos must be an array" };
  if (raw.length > 50) return { ok: false, error: "At most 50 todos" };
  const todos: TodoRecord[] = [];
  let active = 0;
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== "object") return { ok: false, error: "Each todo must be an object" };
    const row = item as Record<string, unknown>;
    if (typeof row.text !== "string") return { ok: false, error: "Each todo needs text" };
    const text = row.text.trim();
    if (text.length < 1 || text.length > 100) {
      return { ok: false, error: "Each todo must be 1-100 characters" };
    }
    const done = row.done === true;
    if (!done) active += 1;
    const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `todo-${index + 1}`;
    const order = typeof row.order === "number" && Number.isFinite(row.order) ? row.order : index;
    const todo: TodoRecord = { id, text, done, order };
    if (typeof row.completedAt === "string" && row.completedAt) todo.completedAt = row.completedAt;
    todos.push(todo);
  }
  if (active > 10) return { ok: false, error: "At most 10 active todos" };
  return { ok: true, todos };
}

export function isDayKey(value: string): boolean {
  if (!DAY_KEY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function isWeekKey(value: string): boolean {
  if (!WEEK_KEY.test(value)) return false;
  const week = Number(value.slice(6));
  return week >= 1 && week <= 53;
}

export function isoWeekKeyFromDay(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map((part) => Number(part));
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayDelta(left: string, right: string): number {
  const start = Date.parse(`${left}T00:00:00.000Z`);
  const end = Date.parse(`${right}T00:00:00.000Z`);
  return Math.round((end - start) / 86400000);
}

export type SessionInput = {
  durationMinutes: number;
  subject: string;
  subjects: string[];
  onTaskPercent: number;
  coinsDelta: number;
  newStreak: number;
  todayKey: string;
  weekKey: string;
  completedTodosCount?: number;
  startedAt: string;
  endedAt: string;
  clientSessionId?: string;
  todos?: TodoRecord[];
  trackingEnabled: boolean;
  noData: boolean;
};

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function optionalIso(value: unknown): string | undefined | null {
  if (value == null) return undefined;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

export function normalizeSession(
  raw: unknown,
  now = new Date(),
): { ok: true; session: SessionInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Session body must be an object" };
  const body = raw as Record<string, unknown>;
  if (
    !finiteNumber(body.durationMinutes) ||
    !Number.isInteger(body.durationMinutes) ||
    body.durationMinutes <= 0 ||
    body.durationMinutes > 1440
  ) {
    return { ok: false, error: "durationMinutes must be an integer between 1 and 1440" };
  }
  const subjects = splitSubjectLabels(Array.isArray(body.subjects) && body.subjects.length > 0 ? body.subjects : body.subject);
  if (subjects.length === 0) return { ok: false, error: "subject must be 1-60 characters" };
  if (subjects.some((subject) => subject.length > 60)) {
    return { ok: false, error: "Each subject must be at most 60 characters" };
  }
  if (!finiteNumber(body.onTaskPercent) || body.onTaskPercent < 0 || body.onTaskPercent > 100) {
    return { ok: false, error: "onTaskPercent must be between 0 and 100" };
  }
  if (body.trackingEnabled != null && typeof body.trackingEnabled !== "boolean") {
    return { ok: false, error: "trackingEnabled must be a boolean" };
  }
  if (body.coinsDelta != null && !finiteNumber(body.coinsDelta)) {
    return { ok: false, error: "coinsDelta must be a number" };
  }
  if (body.newStreak != null && (!finiteNumber(body.newStreak) || !Number.isInteger(body.newStreak) || body.newStreak < 0)) {
    return { ok: false, error: "newStreak must be an integer of at least 0" };
  }
  if (typeof body.todayKey !== "string" || !isDayKey(body.todayKey)) {
    return { ok: false, error: "todayKey must be YYYY-MM-DD" };
  }
  if (typeof body.weekKey !== "string" || !isWeekKey(body.weekKey)) {
    return { ok: false, error: "weekKey must be YYYY-Www" };
  }
  const session: SessionInput = {
    durationMinutes: body.durationMinutes,
    subject: subjects.join(", "),
    subjects,
    onTaskPercent: body.onTaskPercent,
    coinsDelta: finiteNumber(body.coinsDelta) ? body.coinsDelta : 0,
    newStreak: finiteNumber(body.newStreak) ? body.newStreak : 0,
    todayKey: body.todayKey,
    weekKey: body.weekKey,
    trackingEnabled: body.trackingEnabled !== false,
    noData: body.noData === true,
    startedAt: "",
    endedAt: "",
  };
  if (typeof body.clientSessionId === "string" && body.clientSessionId.trim()) {
    session.clientSessionId = body.clientSessionId.trim().slice(0, 80);
  }
  if (body.todos != null) {
    const todos = normalizeTodos(body.todos);
    if (!todos.ok) return todos;
    session.todos = todos.todos;
  }
  if (body.completedTodosCount != null) {
    if (!finiteNumber(body.completedTodosCount) || !Number.isInteger(body.completedTodosCount) || body.completedTodosCount < 0) {
      return { ok: false, error: "completedTodosCount must be an integer of at least 0" };
    }
    session.completedTodosCount = body.completedTodosCount;
  }
  const startedAt = optionalIso(body.startedAt);
  const endedAt = optionalIso(body.endedAt);
  if (startedAt === null || endedAt === null) return { ok: false, error: "startedAt and endedAt must be ISO timestamps" };
  if (!startedAt || !endedAt) return { ok: false, error: "startedAt and endedAt are required" };
  if (endedAt < startedAt) return { ok: false, error: "endedAt must be after startedAt" };
  const startedMs = Date.parse(startedAt);
  const endedMs = Date.parse(endedAt);
  const nowMs = now.getTime();
  if (endedMs > nowMs + 15 * 60_000) return { ok: false, error: "endedAt is too far in the future" };
  if (startedMs < nowMs - 14 * 24 * 60 * 60_000) return { ok: false, error: "startedAt is too far in the past" };
  const elapsedMinutes = (endedMs - startedMs) / 60_000;
  if (elapsedMinutes > 1440 + 2) return { ok: false, error: "session is longer than 24 hours" };
  if (session.durationMinutes > elapsedMinutes + 2) {
    return { ok: false, error: "durationMinutes is longer than the session clock" };
  }
  if (Math.abs(dayDelta(session.todayKey, utcDayKey(new Date(endedAt)))) > 1) {
    return { ok: false, error: "todayKey must match the session end date" };
  }
  if (session.weekKey !== isoWeekKeyFromDay(session.todayKey)) {
    return { ok: false, error: "weekKey must match todayKey" };
  }
  session.startedAt = startedAt;
  session.endedAt = endedAt;
  if (session.noData || !session.trackingEnabled) session.onTaskPercent = 0;
  return { ok: true, session };
}

export const SESSION_RANK_WINDOW_MS = 36 * 60 * 60_000;

export function sessionIsLate(startedAt: string, now: Date): boolean {
  const startedMs = Date.parse(startedAt);
  return Number.isFinite(startedMs) && startedMs < now.getTime() - SESSION_RANK_WINDOW_MS;
}

export function rankingMinutes(
  session: { trackingEnabled: boolean; noData: boolean; durationMinutes: number },
  skipRanking = false,
): number {
  if (skipRanking || !session.trackingEnabled || session.noData) return 0;
  return session.durationMinutes;
}

export function overlapsInterval(
  startedAt: string,
  endedAt: string,
  otherStart: unknown,
  otherEnd: unknown,
): boolean {
  if (typeof otherStart !== "string" || typeof otherEnd !== "string") return false;
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  const otherStartMs = Date.parse(otherStart);
  const otherEndMs = Date.parse(otherEnd);
  if ([start, end, otherStartMs, otherEndMs].some((value) => Number.isNaN(value))) return false;
  return start < otherEndMs && otherStartMs < end;
}

export function applySession(profile: {
  coins: number;
  todayKey: string;
  todayMinutes: number;
  weekKey: string;
  weekMinutes: number;
}, session: SessionInput & { skipRanking?: boolean }): { ok: true; coins: number; todayMinutes: number; weekMinutes: number } | { ok: false; error: string } {
  const coins = profile.coins + session.coinsDelta;
  if (coins < 0) return { ok: false, error: "coinsDelta would make coins negative" };
  const rankedMinutes = rankingMinutes(session, session.skipRanking === true);
  return {
    ok: true,
    coins,
    todayMinutes: profile.todayKey === session.todayKey ? profile.todayMinutes + rankedMinutes : rankedMinutes,
    weekMinutes: profile.weekKey === session.weekKey ? profile.weekMinutes + rankedMinutes : rankedMinutes,
  };
}
