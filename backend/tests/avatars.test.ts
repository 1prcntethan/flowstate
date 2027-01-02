import { beforeEach, describe, expect, it } from "vitest";
import type { ApiEvent } from "../src/auth";
import {
  avatarObjectKey,
  avatarPendingKey,
  avatarPutSignableHeaders,
  confirmedAvatarKey,
  ownsAvatarKey,
  ownsPendingAvatarKey,
  readAvatarKey,
} from "../src/avatars";
import { handleAvatarUploadUrl } from "../src/handlers/avatarUploadUrl";
import { handleConfirmAvatar } from "../src/handlers/confirmAvatar";
import { handleDeleteAvatar } from "../src/handlers/deleteAvatar";
import { handleFollowingLeaderboard } from "../src/handlers/followingLeaderboard";
import { handleGetMe } from "../src/handlers/getMe";
import { handleGetUser } from "../src/handlers/getUser";
import { handleSquadLeaderboard } from "../src/handlers/squadLeaderboard";
import { emptyProfile } from "../src/profile";
import { MemoryAvatarStore } from "./memoryAvatars";
import { MemoryStore } from "./memoryStore";

process.env.USERS_TABLE = "users";
process.env.USERNAMES_TABLE = "usernames";
process.env.SESSIONS_TABLE = "sessions";
process.env.FOLLOWS_TABLE = "follows";
process.env.GROUPS_TABLE = "groups";

const SUB = "user-sub-1";
const OTHER = "user-sub-2";

function event(partial: Partial<ApiEvent> & { sub?: string | null } = {}): ApiEvent {
  const sub = partial.sub === undefined ? SUB : partial.sub;
  return {
    body: partial.body,
    queryStringParameters: partial.queryStringParameters,
    pathParameters: partial.pathParameters,
    requestContext: sub ? { authorizer: { jwt: { claims: { sub } } } } : { authorizer: { jwt: { claims: {} } } },
  };
}

function body(result: { statusCode: number; body: string }) {
  return JSON.parse(result.body) as Record<string, unknown>;
}

function webpBytes(size = 64): Uint8Array {
  return new Uint8Array(size).fill(7);
}

async function seedUser(
  store: MemoryStore,
  userId: string,
  username: string,
  extras: Record<string, unknown> = {},
): Promise<void> {
  await store.put("users", {
    ...emptyProfile(userId),
    username,
    ...extras,
  });
  await store.put("usernames", { username, userId });
}

describe("avatar key helpers", () => {
  it("builds a scoped webp key and rejects keys owned by someone else", () => {
    const key = avatarObjectKey(SUB, 1_700_000_000_000);
    expect(key).toBe(`avatars/${SUB}/1700000000000.webp`);
    expect(ownsAvatarKey(SUB, key)).toBe(true);
    expect(ownsAvatarKey(OTHER, key)).toBe(false);
    expect(ownsAvatarKey(SUB, `avatars/${SUB}/../secret.webp`)).toBe(false);
    expect(ownsAvatarKey(SUB, `avatars/${SUB}/1700000000000.png`)).toBe(false);
    expect(readAvatarKey(key)).toBe(key);
    expect(readAvatarKey("avatars/nope")).toBeNull();
    const pending = avatarPendingKey(SUB, 1_700_000_000_000);
    expect(pending).toBe(`pending/${SUB}/1700000000000.webp`);
    expect(ownsPendingAvatarKey(SUB, pending)).toBe(true);
    expect(ownsPendingAvatarKey(OTHER, pending)).toBe(false);
    expect(ownsPendingAvatarKey(SUB, key)).toBe(false);
    expect(confirmedAvatarKey(pending)).toBe(key);
    expect([...avatarPutSignableHeaders(true)].sort()).toEqual(["content-length", "content-type"]);
    expect([...avatarPutSignableHeaders(false)]).toEqual(["content-type"]);
  });
});

describe("avatar auth", () => {
  it("returns 401 on avatar routes when the JWT sub is missing", async () => {
    const store = new MemoryStore();
    const avatars = new MemoryAvatarStore();
    const missing = event({ sub: null, body: JSON.stringify({ key: "avatars/x/1.webp" }) });
    expect((await handleAvatarUploadUrl(missing, store, avatars)).statusCode).toBe(401);
    expect((await handleConfirmAvatar(missing, store, avatars)).statusCode).toBe(401);
    expect((await handleDeleteAvatar(missing, store, avatars)).statusCode).toBe(401);
  });
});

describe("avatar upload, confirm, and delete", () => {
  let store: MemoryStore;
  let avatars: MemoryAvatarStore;

  beforeEach(async () => {
    store = new MemoryStore();
    avatars = new MemoryAvatarStore();
    await seedUser(store, SUB, "ethan");
  });

  it("returns a short-lived webp PUT URL and a pending key scoped to the caller", async () => {
    const result = await handleAvatarUploadUrl(
      event({ body: JSON.stringify({ contentLength: 80 }) }),
      store,
      avatars,
      () => 1_700_000_000_000,
    );
    expect(result.statusCode).toBe(200);
    expect(body(result)).toMatchObject({
      key: `pending/${SUB}/1700000000000.webp`,
      contentType: "image/webp",
      expiresIn: 120,
      maxBytes: 102400,
    });
    expect(String(body(result).uploadUrl)).toContain("upload=1");
    expect(String(body(result).uploadUrl)).toContain("bytes=80");
  });

  it("still issues a pending upload URL when an older client omits contentLength", async () => {
    const result = await handleAvatarUploadUrl(event(), store, avatars, () => 1_700_000_000_000);
    expect(result.statusCode).toBe(200);
    expect(body(result)).toMatchObject({
      key: `pending/${SUB}/1700000000000.webp`,
      contentType: "image/webp",
      maxBytes: 102400,
    });
    expect(String(body(result).uploadUrl)).toContain("bytes=any");
  });

  it("rejects an upload URL when the declared size is invalid or over 100 KB", async () => {
    const invalid = await handleAvatarUploadUrl(
      event({ body: JSON.stringify({ contentLength: "80" }) }),
      store,
      avatars,
    );
    expect(invalid.statusCode).toBe(400);
    expect(body(invalid).error).toBe("Avatar must be at most 100 KB");

    const big = await handleAvatarUploadUrl(
      event({ body: JSON.stringify({ contentLength: 102401 }) }),
      store,
      avatars,
    );
    expect(big.statusCode).toBe(400);
    expect(body(big).error).toBe("Avatar must be at most 100 KB");
  });

  it("confirms a legacy avatars/ key after the same size and type checks", async () => {
    const key = avatarObjectKey(SUB, 61);
    avatars.put(key, "image/webp", webpBytes(80));
    const result = await handleConfirmAvatar(event({ body: JSON.stringify({ key }) }), store, avatars);
    expect(result.statusCode).toBe(200);
    expect(body(result).avatarKey).toBe(key);
    expect((await store.get("users", { userId: SUB }))?.avatarKey).toBe(key);
    expect(avatars.objects.has(key)).toBe(true);

    const other = avatarObjectKey(OTHER, 62);
    avatars.put(other, "image/webp", webpBytes(80));
    const stolen = await handleConfirmAvatar(event({ body: JSON.stringify({ key: other }) }), store, avatars);
    expect(stolen.statusCode).toBe(400);
    expect(avatars.objects.has(other)).toBe(true);
  });

  it("rejects confirm when the key belongs to another user", async () => {
    const key = avatarPendingKey(OTHER, 11);
    avatars.put(key, "image/webp", webpBytes());
    const result = await handleConfirmAvatar(event({ body: JSON.stringify({ key }) }), store, avatars);
    expect(result.statusCode).toBe(400);
    expect(body(result).error).toBe("Avatar key is invalid");
    expect((await store.get("users", { userId: SUB }))?.avatarKey ?? null).toBeNull();
    expect(avatars.objects.has(key)).toBe(true);
  });

  it("rejects confirm when the object is missing, not webp, or over 100 KB", async () => {
    const missing = avatarPendingKey(SUB, 21);
    expect((await handleConfirmAvatar(event({ body: JSON.stringify({ key: missing }) }), store, avatars)).statusCode).toBe(
      400,
    );

    const pngKey = avatarPendingKey(SUB, 22);
    avatars.put(pngKey, "image/png", webpBytes());
    const png = await handleConfirmAvatar(event({ body: JSON.stringify({ key: pngKey }) }), store, avatars);
    expect(png.statusCode).toBe(400);
    expect(body(png).error).toBe("Avatar must be image/webp");
    expect(avatars.objects.has(pngKey)).toBe(false);

    const bigKey = avatarPendingKey(SUB, 23);
    avatars.put(bigKey, "image/webp", webpBytes(102401));
    const big = await handleConfirmAvatar(event({ body: JSON.stringify({ key: bigKey }) }), store, avatars);
    expect(big.statusCode).toBe(400);
    expect(body(big).error).toBe("Avatar must be at most 100 KB");
    expect(avatars.objects.has(bigKey)).toBe(false);
  });

  it("saves avatarKey, returns a signed URL, and deletes the previous object", async () => {
    const previous = avatarObjectKey(SUB, 31);
    avatars.put(previous, "image/webp", webpBytes());
    await store.update("users", { userId: SUB }, { avatarKey: previous });

    const pending = avatarPendingKey(SUB, 32);
    const next = avatarObjectKey(SUB, 32);
    avatars.put(pending, "image/webp", webpBytes(80));
    const result = await handleConfirmAvatar(event({ body: JSON.stringify({ key: pending }) }), store, avatars);
    expect(result.statusCode).toBe(200);
    const profile = body(result);
    expect(profile.avatarKey).toBe(next);
    expect(String(profile.avatarUrl)).toContain("read=1");
    expect((await store.get("users", { userId: SUB }))?.avatarKey).toBe(next);
    expect(avatars.objects.has(previous)).toBe(false);
    expect(avatars.objects.has(pending)).toBe(false);
    expect(avatars.objects.has(next)).toBe(true);
  });

  it("clears avatarKey and deletes the S3 object", async () => {
    const key = avatarObjectKey(SUB, 41);
    avatars.put(key, "image/webp", webpBytes());
    await store.update("users", { userId: SUB }, { avatarKey: key });
    const result = await handleDeleteAvatar(event(), store, avatars);
    expect(result.statusCode).toBe(200);
    expect(body(result).avatarKey).toBeNull();
    expect(body(result).avatarUrl).toBeNull();
    expect((await store.get("users", { userId: SUB }))?.avatarKey).toBeNull();
    expect(avatars.objects.has(key)).toBe(false);
  });
});

describe("signed avatar URLs on reads", () => {
  let store: MemoryStore;
  let avatars: MemoryAvatarStore;
  const selfKey = avatarObjectKey(SUB, 51);
  const friendKey = avatarObjectKey(OTHER, 52);

  beforeEach(async () => {
    store = new MemoryStore();
    avatars = new MemoryAvatarStore();
    avatars.put(selfKey, "image/webp", webpBytes());
    avatars.put(friendKey, "image/webp", webpBytes());
    await seedUser(store, SUB, "ethan", { avatarKey: selfKey, todayKey: "2026-12-19", weekKey: "2026-W51" });
    await seedUser(store, OTHER, "maya", { avatarKey: friendKey, todayKey: "2026-12-19", weekKey: "2026-W51" });
    await store.put("follows", { followerId: SUB, followeeId: OTHER });
    await store.put("groups", {
      groupId: "squad-1",
      itemKey: "META",
      name: "Night Owls",
      inviteCode: "FLOW-AB23",
      memberCount: 2,
    });
    await store.put("groups", { groupId: "squad-1", itemKey: `MEMBER#${SUB}`, userId: SUB, role: "owner" });
    await store.put("groups", { groupId: "squad-1", itemKey: `MEMBER#${OTHER}`, userId: OTHER, role: "member" });
  });

  it("returns a signed avatarUrl on GET /me and null when unset", async () => {
    const withPhoto = await handleGetMe(event(), store, avatars);
    expect(body(withPhoto).avatarKey).toBe(selfKey);
    expect(String(body(withPhoto).avatarUrl)).toContain("read=1");

    await store.update("users", { userId: SUB }, { avatarKey: null });
    const withoutPhoto = await handleGetMe(event(), store, avatars);
    expect(body(withoutPhoto).avatarKey).toBeNull();
    expect(body(withoutPhoto).avatarUrl).toBeNull();
  });

  it("returns signed avatarUrl on public profile, following, and squad reads without avatarKey", async () => {
    const profile = body(await handleGetUser(event({ pathParameters: { username: "maya" } }), store, avatars));
    expect(String(profile.avatarUrl)).toContain("read=1");
    expect(profile.avatarKey).toBeUndefined();
    expect(profile.userId).toBeUndefined();

    const following = body(await handleFollowingLeaderboard(event(), store, avatars));
    const entries = following.entries as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(2);
    for (const row of entries) {
      expect(String(row.avatarUrl)).toContain("read=1");
      expect(row.avatarKey).toBeUndefined();
    }

    const squad = body(
      await handleSquadLeaderboard(event({ pathParameters: { squadId: "squad-1" } }), store, avatars),
    );
    const members = squad.members as Array<Record<string, unknown>>;
    expect(members).toHaveLength(2);
    for (const row of members) {
      expect(String(row.avatarUrl)).toContain("read=1");
      expect(row.avatarKey).toBeUndefined();
    }
  });

  it("keeps avatarUrl null for legacy rows without avatarKey", async () => {
    await store.update("users", { userId: OTHER }, { avatarKey: undefined });
    const stored = await store.get("users", { userId: OTHER });
    if (stored) {
      delete stored.avatarKey;
      await store.put("users", stored);
    }
    const profile = body(await handleGetUser(event({ pathParameters: { username: "maya" } }), store, avatars));
    expect(profile.avatarUrl).toBeNull();
  });
});
