import "dotenv/config";
import { isoWeekKey, localDayKey, todaySessionBounds } from "../localDay";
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
export type ApiFail = { ok: false; error: string };
export type ApiResult<T> = ApiOk<T> | ApiFail;

type SessionRow = Record<string, unknown>;

function fail(error: unknown): ApiFail {
  if (error instanceof AuthRequiredError) return { ok: false, error: "Sign in required" };
  if (error instanceof BackendConfigError) return { ok: false, error: error.message };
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
    throw new Error(message);
  }
  return parsed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function toClientSession(row: SessionRow): SessionRow {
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
    durationMinutes: row.durationMinutes,
    focusScore,
    pointsEarned,
    onTaskPercent: row.onTaskPercent,
    coinsDelta: row.coinsDelta,
    todayKey: row.todayKey,
    weekKey: row.weekKey,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  };
}

export function sessionWriteBody(result: Record<string, unknown>, now = new Date(), streak = 0) {
  const focusScore = typeof result.focusScore === "number" ? result.focusScore : 0;
  const pointsEarned = typeof result.pointsEarned === "number" ? result.pointsEarned : 0;
  const durationMinutes = typeof result.durationMinutes === "number" ? result.durationMinutes : 0;
  const subject = typeof result.subject === "string" ? result.subject : "";
  const body: Record<string, unknown> = {
    durationMinutes,
    subject,
    onTaskPercent: Math.max(0, Math.min(100, focusScore)),
    coinsDelta: pointsEarned,
    newStreak: typeof result.newStreak === "number" ? result.newStreak : streak,
    todayKey: localDayKey(now),
    weekKey: isoWeekKey(now),
  };
  if (typeof result.todosCompleted === "number") body.completedTodosCount = result.todosCompleted;
  if (typeof result.startedAt === "string") body.startedAt = result.startedAt;
  if (typeof result.endedAt === "string") body.endedAt = result.endedAt;
  return body;
}

async function listSessions(query: string): Promise<SessionRow[]> {
  const sessions: SessionRow[] = [];
  let nextToken: string | null = null;
  do {
    const suffix = nextToken ? `${query}&nextToken=${encodeURIComponent(nextToken)}` : query;
    const page = asRecord(await request("GET", `/sessions?${suffix}`));
    const rows = Array.isArray(page.sessions) ? page.sessions : [];
    for (const row of rows) {
      if (row && typeof row === "object") sessions.push(toClientSession(row as SessionRow));
    }
    nextToken = typeof page.nextToken === "string" ? page.nextToken : null;
  } while (nextToken);
  return sessions;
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
    const current = asRecord(await request("GET", `/me?${periodQuery()}`));
    const streak = typeof current.streak === "number" ? current.streak : 0;
    const saved = asRecord(await request("POST", "/sessions", sessionWriteBody(result, new Date(), streak)));
    return { ok: true, profile: asRecord(saved.profile) };
  } catch (error) {
    return fail(error);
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

export async function requestAvatarUploadUrl(): Promise<
  ApiResult<{ uploadUrl: string; key: string; contentType: string; maxBytes: number }>
> {
  try {
    const body = asRecord(await request("POST", "/me/avatar-upload-url"));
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

  const signed = await requestAvatarUploadUrl();
  if (!signed.ok) return signed;
  if (payload.byteLength > signed.maxBytes) return { ok: false, error: "Avatar must be at most 100 KB." };

  try {
    const uploaded = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": signed.contentType || AVATAR_CONTENT_TYPE },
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
