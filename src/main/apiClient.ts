import "dotenv/config";
import { rollingYearStart, sessionStudyDay } from "../heatmap";
import { splitSubjectLabels } from "../history";
import { isoWeekKey, localDayKey, sessionBoundsForDayKeys, todaySessionBounds } from "../localDay";
import { AuthRequiredError, getValidIdToken } from "./auth";
import { BackendConfigError, readBackendConfig } from "./backendConfig";

const FORBIDDEN_FIELDS = [
  "screenshot",
  "image",
  "ocrText",
  "rawOcr",
  "screenText",
  "focusedApp",
  "windowTitle",
  "userId",
] as const;

export type ApiOk<T> = { ok: true } & T;
export type ApiFail = { ok: false; error: string; status?: number };

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}
export type ApiResult<T> = ApiOk<T> | ApiFail;

type SessionRow = Record<string, unknown>;

function fail(error: unknown): ApiFail {
  if (error instanceof AuthRequiredError) return { ok: false, error: "Sign in required", status: 401 };
  if (error instanceof BackendConfigError) return { ok: false, error: error.message };
  if (error instanceof ApiError) return { ok: false, error: error.message, status: error.status };
  if (error instanceof Error) return { ok: false, error: error.message };
  return { ok: false, error: String(error) };
}

function periodQuery(now = new Date()): string {
  const params = new URLSearchParams({
    todayKey: localDayKey(now),
    weekKey: isoWeekKey(now),
  });
  return params.toString();
}

function assertNoForbidden(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbidden(item);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if ((FORBIDDEN_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`Refusing to send forbidden field: ${key}`);
    }
    assertNoForbidden(child);
  }
}

async function request(method: string, path: string, body?: unknown): Promise<unknown> {
  const config = readBackendConfig();
  if (body !== undefined) assertNoForbidden(body);

  const send = async (forceRefresh: boolean) => {
    const idToken = await getValidIdToken({ forceRefresh });
    const response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response;
  };

  let response: Response;
  try {
    response = await send(false);
    if (response.status === 401) response = await send(true);
  } catch (error) {
    if (error instanceof AuthRequiredError || error instanceof BackendConfigError) throw error;
    throw new Error("Could not reach the FlowState API");
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const message =
      parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string"
        ? parsed.error
        : `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }
  return parsed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function toClientSession(row: SessionRow): SessionRow {
  const noData = row.noData === true;
  const trackingEnabled = row.trackingEnabled !== false;
  const focusScore =
    typeof row.focusScore === "number"
      ? row.focusScore
      : typeof row.onTaskPercent === "number"
        ? row.onTaskPercent
        : 0;
  const pointsEarned =
    typeof row.pointsEarned === "number"
      ? row.pointsEarned
      : typeof row.coinsDelta === "number"
        ? row.coinsDelta
        : 0;
  return {
    sessionId: row.sessionId,
    subject: row.subject,
    subjects: row.subjects,
    durationMinutes: row.durationMinutes,
    focusScore: !trackingEnabled || noData ? null : focusScore,
    pointsEarned,
    onTaskPercent: row.onTaskPercent,
    coinsDelta: row.coinsDelta,
    todayKey: row.todayKey,
    weekKey: row.weekKey,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    trackingEnabled,
    noData,
  };
}

export function sessionWriteBody(result: Record<string, unknown>, now = new Date()) {
  const focusScore = typeof result.focusScore === "number" ? result.focusScore : 0;
  const durationMinutes = typeof result.durationMinutes === "number" ? result.durationMinutes : 0;
  const subjects = splitSubjectLabels(
    Array.isArray(result.subjects) && result.subjects.length > 0 ? result.subjects : result.subject,
  );
  const subject = subjects.join(", ");
  const endedAt = typeof result.endedAt === "string" ? result.endedAt : now.toISOString();
  const endedDate = new Date(endedAt);
  const daySource = Number.isNaN(endedDate.getTime()) ? now : endedDate;
  const trackingEnabled = result.trackingEnabled !== false;
  const noData = result.noData === true;
  const body: Record<string, unknown> = {
    durationMinutes,
    subject,
    subjects,
    onTaskPercent: trackingEnabled && !noData ? Math.max(0, Math.min(100, focusScore)) : 0,
    todayKey: localDayKey(daySource),
    weekKey: isoWeekKey(daySource),
    endedAt,
    trackingEnabled,
    noData,
  };
  if (typeof result.todosCompleted === "number") body.completedTodosCount = result.todosCompleted;
  if (typeof result.startedAt === "string") body.startedAt = result.startedAt;
  if (typeof result.clientSessionId === "string" && result.clientSessionId.trim()) {
    body.clientSessionId = result.clientSessionId.trim();
  }
  if (Array.isArray(result.todos)) body.todos = result.todos;
  return body;
}

async function fetchSessionPage(query: string): Promise<{ sessions: SessionRow[]; nextToken: string | null }> {
  const page = asRecord(await request("GET", `/sessions?${query}`));
  const rows = Array.isArray(page.sessions) ? page.sessions : [];
  return {
    sessions: rows.flatMap((row) => (row && typeof row === "object" ? [toClientSession(row as SessionRow)] : [])),
    nextToken: typeof page.nextToken === "string" ? page.nextToken : null,
  };
}

async function listSessions(
  query: string,
  options: { cap?: number; stopBeforeDay?: string } = {},
): Promise<SessionRow[]> {
  const cap = options.cap ?? Number.POSITIVE_INFINITY;
  const sessions: SessionRow[] = [];
  let nextToken: string | null = null;
  do {
    const suffix = nextToken ? `${query}&nextToken=${encodeURIComponent(nextToken)}` : query;
    const page = await fetchSessionPage(suffix);
    sessions.push(...page.sessions);
    nextToken = page.nextToken;
    const oldest = page.sessions[page.sessions.length - 1];
    const oldestDay = oldest ? sessionStudyDay(oldest) : null;
    if (options.stopBeforeDay && oldestDay && oldestDay < options.stopBeforeDay) break;
  } while (nextToken && sessions.length < cap);
  return sessions.slice(0, cap);
}

export async function getUserProfile(): Promise<
  { ok: true; profile: Record<string, unknown> } | { ok: false; error: string; profile: null }
> {
  try {
    const profile = asRecord(await request("GET", `/me?${periodQuery()}`));
    return { ok: true, profile };
  } catch (error) {
    return { ok: false, error: fail(error).error, profile: null };
  }
}

export async function claimUsername(username: string): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("POST", "/me/username", { username }));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function updateUserSubjects(subjects: string[]): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("PUT", "/me/subjects", { subjects }));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function updateUserTodos(todos: unknown[]): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("PUT", "/me/todos", { todos }));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function saveSession(result: Record<string, unknown>): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const saved = asRecord(await request("POST", "/sessions", sessionWriteBody(result)));
    return { ok: true, profile: asRecord(saved.profile) };
  } catch (error) {
    return fail(error);
  }
}

export async function getSessionsPage(
  limit = 50,
  nextToken?: string | null,
  span?: { startKey: string; endKey: string } | null,
): Promise<
  | { ok: true; sessions: SessionRow[]; nextToken: string | null }
  | { ok: false; error: string; sessions: SessionRow[]; nextToken: null }
> {
  try {
    const size = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 50;
    const params = span
      ? new URLSearchParams({
          range: "span",
          start: sessionBoundsForDayKeys(span.startKey, span.endKey).start,
          end: sessionBoundsForDayKeys(span.startKey, span.endKey).end,
          limit: String(size),
        })
      : new URLSearchParams({ range: "all", limit: String(size) });
    if (nextToken) params.set("nextToken", nextToken);
    const page = await fetchSessionPage(params.toString());
    return { ok: true, sessions: page.sessions, nextToken: page.nextToken };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [], nextToken: null };
  }
}

export async function getSessions(): Promise<
  { ok: true; sessions: SessionRow[] } | { ok: false; error: string; sessions: SessionRow[] }
> {
  try {
    return { ok: true, sessions: await listSessions("range=all&limit=100") };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [] };
  }
}

const YEAR_SESSION_CAP = 20000;

function spanQuery(startKey: string, endKey: string): string {
  const bounds = sessionBoundsForDayKeys(startKey, endKey);
  const params = new URLSearchParams({
    range: "span",
    start: bounds.start,
    end: bounds.end,
    limit: "100",
  });
  return params.toString();
}

export async function getSessionsInRange(
  startKey: string,
  endKey: string,
): Promise<{ ok: true; sessions: SessionRow[] } | { ok: false; error: string; sessions: SessionRow[] }> {
  try {
    return {
      ok: true,
      sessions: await listSessions(spanQuery(startKey, endKey), { cap: YEAR_SESSION_CAP }),
    };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [] };
  }
}

export async function getHeatmapSessions(): Promise<
  { ok: true; sessions: SessionRow[] } | { ok: false; error: string; sessions: SessionRow[] }
> {
  try {
    const now = new Date();
    const startKey = localDayKey(rollingYearStart(now));
    const endKey = localDayKey(now);
    return {
      ok: true,
      sessions: await listSessions(spanQuery(startKey, endKey), { cap: YEAR_SESSION_CAP }),
    };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [] };
  }
}

export async function deleteSessionHistory(): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("DELETE", "/sessions"));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteAccount(): Promise<ApiResult<{ deleted: true }>> {
  try {
    await request("DELETE", "/me");
    return { ok: true, deleted: true };
  } catch (error) {
    return fail(error);
  }
}

export async function getTodaySessions(): Promise<
  { ok: true; sessions: SessionRow[] } | { ok: false; error: string; sessions: SessionRow[] }
> {
  try {
    const { todayStart, todayEnd } = todaySessionBounds(new Date());
    const query = new URLSearchParams({
      range: "today",
      todayStart,
      todayEnd,
      limit: "100",
    });
    return { ok: true, sessions: await listSessions(query.toString()) };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [] };
  }
}

export async function getRecentSessions(length: number): Promise<
  { ok: true; sessions: SessionRow[] } | { ok: false; error: string; sessions: SessionRow[] }
> {
  try {
    const limit = Number.isInteger(length) ? Math.min(100, Math.max(1, length)) : 5;
    const page = asRecord(await request("GET", `/sessions?range=all&limit=${limit}`));
    const rows = Array.isArray(page.sessions) ? page.sessions : [];
    return {
      ok: true,
      sessions: rows.flatMap((row) => (row && typeof row === "object" ? [toClientSession(row as SessionRow)] : [])),
    };
  } catch (error) {
    return { ok: false, error: fail(error).error, sessions: [] };
  }
}

export type DayBucket = {
  minutes: number;
  sessions: number;
  focusSum: number;
  gradeSum: number;
};

export type SocialRollupFields = {
  dailyRollup: Record<string, DayBucket>;
  recentSubjects: string[];
  subjectMinutes: Record<string, number>;
  subjectDaily: Record<string, Record<string, number>>;
};

export async function getPublicProfile(username: string) {
  try {
    const profile = asRecord(await request("GET", `/users/${encodeURIComponent(username)}?${periodQuery()}`));
    return { ok: true as const, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function followUser(username: string) {
  try {
    return { ok: true as const, result: await request("POST", `/follows/${encodeURIComponent(username)}`) };
  } catch (error) {
    return fail(error);
  }
}

export async function unfollowUser(username: string) {
  try {
    return { ok: true as const, result: await request("DELETE", `/follows/${encodeURIComponent(username)}`) };
  } catch (error) {
    return fail(error);
  }
}

export async function reportUser(payload: { username: string; reason: string; note?: string; squadId?: string }) {
  try {
    return { ok: true as const, result: await request("POST", "/reports", payload) };
  } catch (error) {
    return fail(error);
  }
}

export async function blockUser(username: string) {
  try {
    return { ok: true as const, result: await request("POST", `/blocks/${encodeURIComponent(username)}`) };
  } catch (error) {
    return fail(error);
  }
}

export async function unblockUser(username: string) {
  try {
    return { ok: true as const, result: await request("DELETE", `/blocks/${encodeURIComponent(username)}`) };
  } catch (error) {
    return fail(error);
  }
}

export async function getFollowingLeaderboard(): Promise<
  | { ok: true; entries: Array<Record<string, unknown> & Partial<SocialRollupFields>> }
  | { ok: false; error: string; entries: Array<Record<string, unknown> & Partial<SocialRollupFields>> }
> {
  try {
    const body = asRecord(await request("GET", `/leaderboard/following?${periodQuery()}`));
    const entries = Array.isArray(body.entries)
      ? body.entries.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      : [];
    return { ok: true as const, entries };
  } catch (error) {
    return { ok: false as const, error: fail(error).error, entries: [] };
  }
}

export async function getFollowersLeaderboard(): Promise<
  | { ok: true; entries: Array<Record<string, unknown> & Partial<SocialRollupFields>> }
  | { ok: false; error: string; entries: Array<Record<string, unknown> & Partial<SocialRollupFields>> }
> {
  try {
    const body = asRecord(await request("GET", `/leaderboard/followers?${periodQuery()}`));
    const entries = Array.isArray(body.entries)
      ? body.entries.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      : [];
    return { ok: true as const, entries };
  } catch (error) {
    return { ok: false as const, error: fail(error).error, entries: [] };
  }
}

export async function createSquad(name: string) {
  try {
    return { ok: true as const, squad: await request("POST", "/squads", { name }) };
  } catch (error) {
    return fail(error);
  }
}

export async function joinSquad(inviteCode: string) {
  try {
    return { ok: true as const, squad: await request("POST", "/squads/join", { inviteCode }) };
  } catch (error) {
    return fail(error);
  }
}

export async function leaveSquad(squadId: string) {
  try {
    return { ok: true as const, result: await request("DELETE", `/squads/${encodeURIComponent(squadId)}/leave`) };
  } catch (error) {
    return fail(error);
  }
}

export async function getSquads() {
  try {
    const body = asRecord(await request("GET", "/squads"));
    return { ok: true as const, squads: Array.isArray(body.squads) ? body.squads : [] };
  } catch (error) {
    return { ok: false as const, error: fail(error).error, squads: [] };
  }
}

const AVATAR_MAX_BYTES = 102400;
const AVATAR_CONTENT_TYPE = "image/webp";

function asAvatarBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

export async function requestAvatarUploadUrl(
  contentLength: number,
): Promise<ApiResult<{ uploadUrl: string; key: string; contentType: string; maxBytes: number }>> {
  try {
    const body = asRecord(await request("POST", "/me/avatar-upload-url", { contentLength }));
    const uploadUrl = typeof body.uploadUrl === "string" ? body.uploadUrl : "";
    const key = typeof body.key === "string" ? body.key : "";
    const contentType = typeof body.contentType === "string" ? body.contentType : AVATAR_CONTENT_TYPE;
    const maxBytes = typeof body.maxBytes === "number" ? body.maxBytes : AVATAR_MAX_BYTES;
    if (!uploadUrl.startsWith("https://") || !key) {
      throw new Error("Avatar upload is not available");
    }
    return { ok: true, uploadUrl, key, contentType, maxBytes };
  } catch (error) {
    return fail(error);
  }
}

export async function confirmAvatar(key: string): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("POST", "/me/avatar/confirm", { key }));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteAvatar(): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  try {
    const profile = asRecord(await request("DELETE", "/me/avatar"));
    return { ok: true, profile };
  } catch (error) {
    return fail(error);
  }
}

export async function saveAvatar(bytes: unknown): Promise<ApiResult<{ profile: Record<string, unknown> }>> {
  const payload = asAvatarBytes(bytes);
  if (!payload || payload.byteLength === 0) return { ok: false, error: "Choose a photo to upload." };
  if (payload.byteLength > AVATAR_MAX_BYTES) return { ok: false, error: "Avatar must be at most 100 KB." };

  const signed = await requestAvatarUploadUrl(payload.byteLength);
  if (!signed.ok) return signed;
  if (payload.byteLength > signed.maxBytes) return { ok: false, error: "Avatar must be at most 100 KB." };

  try {
    const uploaded = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": signed.contentType || AVATAR_CONTENT_TYPE,
        "Content-Length": String(payload.byteLength),
      },
      body: payload,
    });
    if (!uploaded.ok) return { ok: false, error: "Could not upload the photo. Try again." };
  } catch {
    return { ok: false, error: "Could not upload the photo. Try again." };
  }

  return confirmAvatar(signed.key);
}

export async function getSquadLeaderboard(squadId: string): Promise<
  | {
      ok: true;
      squad: unknown;
      members: Array<Record<string, unknown> & Partial<SocialRollupFields>>;
    }
  | {
      ok: false;
      error: string;
      squad: null;
      members: Array<Record<string, unknown> & Partial<SocialRollupFields>>;
    }
> {
  try {
    const body = asRecord(
      await request("GET", `/squads/${encodeURIComponent(squadId)}/leaderboard?${periodQuery()}`),
    );
    const members = Array.isArray(body.members)
      ? body.members.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      : [];
    return { ok: true as const, squad: body.squad ?? null, members };
  } catch (error) {
    return { ok: false as const, error: fail(error).error, squad: null, members: [] };
  }
}
