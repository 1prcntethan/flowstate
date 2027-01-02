import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isoWeekKey, localDayKey } from "../src/localDay";

const getValidIdToken = vi.fn();

vi.mock("../src/main/auth", () => ({
  getValidIdToken: (...args: unknown[]) => getValidIdToken(...args),
  AuthRequiredError: class AuthRequiredError extends Error {
    constructor(message = "Sign in required") {
      super(message);
      this.name = "AuthRequiredError";
    }
  },
}));

describe("api client", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env.FLOWSTATE_API_URL = "https://example.execute-api.us-west-1.amazonaws.com/dev";
    process.env.FLOWSTATE_COGNITO_USER_POOL_ID = "us-west-1_example";
    process.env.FLOWSTATE_COGNITO_CLIENT_ID = "client123";
    getValidIdToken.mockReset();
    getValidIdToken.mockResolvedValue("id-token-1");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a Bearer id token and local day and week keys", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ coins: 3, streak: 1 }),
    });
    const { getUserProfile } = await import("../src/main/apiClient");
    const result = await getUserProfile();
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/me?");
    expect(url).toContain(`todayKey=${localDayKey(new Date())}`);
    expect(url).toContain(`weekKey=${isoWeekKey(new Date())}`);
    expect(init.headers).toMatchObject({
      Authorization: "Bearer id-token-1",
      "Content-Type": "application/json",
    });
  });

  it("force-refreshes once after a 401 and retries", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => JSON.stringify({ error: "Unauthorized" }) })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ sessions: [], nextToken: null }) });
    getValidIdToken.mockResolvedValueOnce("stale-token").mockResolvedValueOnce("fresh-token");
    const { getSessions } = await import("../src/main/apiClient");
    const result = await getSessions();
    expect(result.ok).toBe(true);
    expect(getValidIdToken).toHaveBeenNthCalledWith(1, { forceRefresh: false });
    expect(getValidIdToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(second[1].headers).toMatchObject({ Authorization: "Bearer fresh-token" });
  });

  it("posts only aggregate session fields", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ session: {}, profile: { coins: 8 } }),
    });
    const { saveSession, sessionWriteBody } = await import("../src/main/apiClient");
    const body = sessionWriteBody(
      {
        subject: "Calculus",
        durationMinutes: 25,
        focusScore: 91,
        pointsEarned: 8,
        todosCompleted: 2,
        screenshot: "nope",
        ocrText: "secret",
        focusedApp: "Notes",
        userId: "attacker",
        endedAt: "2026-12-20T18:00:00.000Z",
        startedAt: "2026-12-20T17:35:00.000Z",
        clientSessionId: "session-1",
      },
      new Date("2026-12-20T18:00:00"),
    );
    expect(body).toEqual({
      durationMinutes: 25,
      subject: "Calculus",
      subjects: ["Calculus"],
      onTaskPercent: 91,
      todayKey: localDayKey(new Date("2026-12-20T18:00:00")),
      weekKey: isoWeekKey(new Date("2026-12-20T18:00:00")),
      completedTodosCount: 2,
      endedAt: "2026-12-20T18:00:00.000Z",
      startedAt: "2026-12-20T17:35:00.000Z",
      clientSessionId: "session-1",
      trackingEnabled: true,
      noData: false,
    });
    expect(JSON.stringify(body)).not.toContain("screenshot");
    expect(JSON.stringify(body)).not.toContain("ocrText");
    expect(JSON.stringify(body)).not.toContain("focusedApp");
    expect(JSON.stringify(body)).not.toContain("attacker");

    const saved = await saveSession({
      subject: "Calculus",
      durationMinutes: 25,
      focusScore: 91,
      pointsEarned: 8,
      todosCompleted: 2,
      screenshot: "nope",
      ocrText: "page text",
      focusedApp: "Notes",
    });
    expect(saved.ok).toBe(true);
    const post = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(post[0]).toContain("/sessions");
    const sent = JSON.parse(String(post[1].body)) as Record<string, unknown>;
    expect(sent.screenshot).toBeUndefined();
    expect(sent.ocrText).toBeUndefined();
    expect(sent.focusedApp).toBeUndefined();
    expect(sent.userId).toBeUndefined();
    expect(sent.subject).toBe("Calculus");
  });

  it("keys the session day from endedAt, not the save clock", async () => {
    const { sessionWriteBody } = await import("../src/main/apiClient");
    const endedAt = "2026-12-20T07:50:00.000Z";
    const body = sessionWriteBody(
      {
        subject: "Calculus",
        durationMinutes: 25,
        focusScore: 91,
        endedAt,
      },
      new Date("2026-12-21T08:10:00"),
    );
    expect(body.todayKey).toBe(localDayKey(new Date(endedAt)));
    expect(body.weekKey).toBe(isoWeekKey(new Date(endedAt)));
  });

  it("writes no-data sessions without a focus score", async () => {
    const { sessionWriteBody, toClientSession } = await import("../src/main/apiClient");
    const body = sessionWriteBody({
      subject: "Calculus",
      durationMinutes: 20,
      focusScore: null,
      noData: true,
      trackingEnabled: true,
      endedAt: "2026-12-20T18:00:00.000Z",
      startedAt: "2026-12-20T17:40:00.000Z",
    });
    expect(body).toMatchObject({ noData: true, onTaskPercent: 0, trackingEnabled: true });
    expect(
      toClientSession({
        sessionId: "SESSION#2026-12-20T18:00:00.000Z",
        durationMinutes: 20,
        onTaskPercent: 0,
        coinsDelta: 0,
        trackingEnabled: true,
        noData: true,
      }),
    ).toMatchObject({ focusScore: null, noData: true, pointsEarned: 0 });
  });

  it("uploads avatar bytes to the presigned URL and confirms with the key", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            uploadUrl: "https://avatars.example/put",
            key: "pending/user-sub-1/1.webp",
            contentType: "image/webp",
            maxBytes: 102400,
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => "",
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ avatarUrl: "https://avatars.example/get", avatarKey: "avatars/user-sub-1/1.webp" }),
      });
    const { saveAvatar } = await import("../src/main/apiClient");
    const result = await saveAvatar(new Uint8Array(32).fill(1));
    expect(result.ok).toBe(true);
    const presign = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(presign[0]).toContain("/me/avatar-upload-url");
    expect(JSON.parse(String(presign[1].body))).toEqual({ contentLength: 32 });
    const put = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(put[0]).toBe("https://avatars.example/put");
    expect(put[1].method).toBe("PUT");
    expect((put[1].headers as Record<string, string>)["Content-Type"]).toBe("image/webp");
    expect((put[1].headers as Record<string, string>)["Content-Length"]).toBe("32");
    expect(put[1].headers).not.toHaveProperty("Authorization");
    const confirm = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(confirm[0]).toContain("/me/avatar/confirm");
    expect(JSON.parse(String(confirm[1].body))).toEqual({ key: "pending/user-sub-1/1.webp" });
    expect(JSON.stringify(confirm[1].body)).not.toContain("image");
  });

  it("returns a clear error when the API is unconfigured or offline", async () => {
    delete process.env.FLOWSTATE_API_URL;
    const { getUserProfile } = await import("../src/main/apiClient");
    const missing = await getUserProfile();
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("FLOWSTATE_API_URL");

    process.env.FLOWSTATE_API_URL = "https://example.execute-api.us-west-1.amazonaws.com/dev";
    fetchMock.mockRejectedValue(new Error("network down"));
    const offline = await getUserProfile();
    expect(offline.ok).toBe(false);
    if (!offline.ok) expect(offline.error).toBe("Could not reach the FlowState API");
  });
});
