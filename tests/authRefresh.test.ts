import { describe, expect, it, vi } from "vitest";
import { idTokenNeedsRefresh, jwtExpiresAtMs } from "../src/jwtExpiry";
import { AuthRequiredError, createTokenSession, type StoredTokens } from "../src/main/sessionRefresh";

function jwtWithExp(expSeconds: number): string {
  const payload = Buffer.from(JSON.stringify({ exp: expSeconds, sub: "user-1" })).toString("base64url");
  return `header.${payload}.sig`;
}

function tokens(idToken: string): StoredTokens {
  return {
    idToken,
    accessToken: "access",
    refreshToken: "refresh",
    username: "ethan@example.com",
  };
}

describe("id token expiry", () => {
  it("detects a token inside the five minute refresh window", () => {
    const now = Date.parse("2026-12-20T00:00:00.000Z");
    const fresh = jwtWithExp(Math.floor(now / 1000) + 20 * 60);
    const soon = jwtWithExp(Math.floor(now / 1000) + 4 * 60);
    expect(jwtExpiresAtMs(fresh)).toBe((Math.floor(now / 1000) + 20 * 60) * 1000);
    expect(idTokenNeedsRefresh(fresh, now)).toBe(false);
    expect(idTokenNeedsRefresh(soon, now)).toBe(true);
    expect(idTokenNeedsRefresh("not-a-jwt", now)).toBe(true);
  });
});

describe("session refresh", () => {
  it("returns a fresh id token without refreshing", async () => {
    const now = Date.parse("2026-12-20T00:00:00.000Z");
    const current = tokens(jwtWithExp(Math.floor(now / 1000) + 30 * 60));
    const refresh = vi.fn();
    const session = createTokenSession({
      load: () => current,
      save: () => undefined,
      clear: () => undefined,
      refresh,
      now: () => now,
    });
    await expect(session.getValidIdToken()).resolves.toBe(current.idToken);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent refreshes and supports a forced refresh", async () => {
    const now = Date.parse("2026-12-20T00:00:00.000Z");
    let stored = tokens(jwtWithExp(Math.floor(now / 1000) + 60));
    let calls = 0;
    const session = createTokenSession({
      load: () => stored,
      save: (next) => {
        stored = next;
      },
      clear: () => undefined,
      refresh: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return tokens(jwtWithExp(Math.floor(now / 1000) + 3600));
      },
      now: () => now,
    });

    const [first, second] = await Promise.all([session.getValidIdToken(), session.getValidIdToken()]);
    expect(first).toBe(second);
    expect(calls).toBe(1);

    const forced = await session.getValidIdToken({ forceRefresh: true });
    expect(forced).toBe(stored.idToken);
    expect(calls).toBe(2);
  });

  it("clears stored tokens when the refresh token is rejected", async () => {
    const now = Date.parse("2026-12-20T00:00:00.000Z");
    let stored: StoredTokens | null = tokens(jwtWithExp(Math.floor(now / 1000) - 10));
    const session = createTokenSession({
      load: () => stored,
      save: (next) => {
        stored = next;
      },
      clear: () => {
        stored = null;
      },
      refresh: async () => {
        throw new Error("Refresh Token has expired");
      },
      now: () => now,
    });

    await expect(session.getValidIdToken()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(stored).toBeNull();
  });
});
