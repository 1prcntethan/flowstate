import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NavBarBottom from "../src/components/NavBarBottom";
import {
  apiStatusMessage,
  displayHandle,
  followingOnlySelf,
  formatFocusDuration,
  memberCountLabel,
  normalizeInviteCode,
  normalizeUsernameInput,
  rankLeaderboard,
  readLeaderboardEntry,
  readPublicProfile,
  readSquad,
  sortLeaderboard,
  usernameClaimError,
  validateSquadName,
  validateUsername,
  type LeaderboardEntry,
} from "../src/leaderboard";

const emptyRollups = {
  dailyRollup: {},
  recentSubjects: [] as string[],
  subjectMinutes: {},
  subjectDaily: {},
  avatarUrl: null as string | null,
};

const rows: LeaderboardEntry[] = [
  {
    username: "maya",
    todayMinutes: 10,
    weekMinutes: 40,
    streak: 2,
    studiedToday: true,
    lastStudiedAt: "2026-12-19T12:00:00.000Z",
    isSelf: false,
    ...emptyRollups,
  },
  {
    username: "ethan",
    todayMinutes: 25,
    weekMinutes: 80,
    streak: 4,
    studiedToday: true,
    lastStudiedAt: "2026-12-19T15:00:00.000Z",
    isSelf: true,
    ...emptyRollups,
  },
  {
    username: "alex",
    todayMinutes: 25,
    weekMinutes: 80,
    streak: 1,
    studiedToday: true,
    lastStudiedAt: "2026-12-19T11:00:00.000Z",
    isSelf: false,
    ...emptyRollups,
  },
];

describe("username helpers", () => {
  it("normalizes @handles, spaces, and case", () => {
    expect(normalizeUsernameInput("  @Maya_1  ")).toBe("maya_1");
    expect(normalizeUsernameInput("@@ethan.study")).toBe("ethan.study");
  });

  it("accepts a legal username and rejects short, illegal, or reserved names", () => {
    expect(validateUsername("@Ethan")).toEqual({ ok: true, username: "ethan" });
    expect(validateUsername("ab").ok).toBe(false);
    expect(validateUsername("has space").ok).toBe(false);
    expect(validateUsername("admin")).toEqual({ ok: false, error: "Username is reserved" });
  });

  it("maps taken and reserved server errors", () => {
    expect(usernameClaimError("Username is already taken")).toBe("That username is already taken.");
    expect(usernameClaimError("Request failed (409)")).toBe("That username is already taken.");
    expect(usernameClaimError("Username is reserved")).toBe("That username is reserved.");
  });
});

describe("invite codes and durations", () => {
  it("normalizes old and new invite codes with or without the hyphen", () => {
    expect(normalizeInviteCode(" flow-ab23 ")).toBe("FLOW-AB23");
    expect(normalizeInviteCode("FLOWAB23")).toBe("FLOW-AB23");
    expect(normalizeInviteCode("flow-ab23cd45")).toBe("FLOW-AB23CD45");
    expect(normalizeInviteCode("FLOWAB23CD45")).toBe("FLOW-AB23CD45");
    expect(normalizeInviteCode(" FLOW-AB23CD45 ")).toBe("FLOW-AB23CD45");
    expect(normalizeInviteCode("FLOW-AB23CD45")?.length).toBe(13);
    expect(normalizeInviteCode("ab23")).toBeNull();
    expect(normalizeInviteCode("FLOW-IO01")).toBeNull();
    expect(normalizeInviteCode("FLOW-AB23CD4")).toBeNull();
    expect(normalizeInviteCode("nope")).toBeNull();
  });

  it("formats focus minutes as 0m, 45m, and 1h 20m", () => {
    expect(formatFocusDuration(0)).toBe("0m");
    expect(formatFocusDuration(45)).toBe("45m");
    expect(formatFocusDuration(80)).toBe("1h 20m");
    expect(formatFocusDuration(60)).toBe("1h");
  });
});

describe("leaderboard display helpers", () => {
  it("sorts by week minutes, then today minutes, then username, and assigns ranks", () => {
    expect(sortLeaderboard(rows).map((row) => row.username)).toEqual(["alex", "ethan", "maya"]);
    expect(rankLeaderboard(rows).map((row) => [row.rank, row.username])).toEqual([
      [1, "alex"],
      [2, "ethan"],
      [3, "maya"],
    ]);
  });

  it("reads public rows and drops email, todos, and user ids", () => {
    const profile = readPublicProfile({
      username: "Maya",
      streak: 2,
      todayMinutes: 10,
      weekMinutes: 30,
      followerCount: 3,
      followingCount: 1,
      isFollowing: true,
      isSelf: false,
      email: "maya@example.com",
      todos: [{ text: "secret" }],
      userId: "user-sub-2",
    });
    expect(profile).toEqual({
      username: "maya",
      streak: 2,
      todayMinutes: 10,
      weekMinutes: 30,
      lastStudiedAt: null,
      followerCount: 3,
      followingCount: 1,
      isFollowing: true,
      followsYou: false,
      isSelf: false,
      isBlocked: false,
      dailyRollup: {},
      recentSubjects: [],
      subjectMinutes: {},
      subjectDaily: {},
      avatarUrl: null,
    });
    expect(JSON.stringify(profile)).not.toContain("maya@example.com");
    expect(JSON.stringify(profile)).not.toContain("secret");
    expect(JSON.stringify(profile)).not.toContain("user-sub-2");
    expect(profile?.avatarUrl).toBeNull();
    const withPhoto = readPublicProfile({
      username: "Maya",
      avatarUrl: "https://avatars.example/maya.webp",
    });
    expect(withPhoto?.avatarUrl).toBe("https://avatars.example/maya.webp");
    expect(readPublicProfile({ username: "Maya", avatarUrl: "http://insecure.example/x" })?.avatarUrl).toBeNull();

    const entry = readLeaderboardEntry({
      username: "ethan",
      todayMinutes: 20,
      weekMinutes: 50,
      streak: 4,
      studiedToday: true,
      isSelf: true,
      email: "ethan@example.com",
    });
    expect(entry?.username).toBe("ethan");
    expect(JSON.stringify(entry)).not.toContain("ethan@example.com");
    expect(displayHandle("ethan")).toBe("@ethan");
    expect(followingOnlySelf([{ ...rows[1] }])).toBe(true);
    expect(followingOnlySelf(rows)).toBe(false);
  });

  it("reads a squad summary and labels member count", () => {
    expect(
      readSquad({
        squadId: "squad-1",
        name: "Night Owls",
        inviteCode: "flow-ab23",
        memberCount: 3,
        role: "owner",
        joinedAt: "2026-12-19T00:00:00.000Z",
      }),
    ).toEqual({
      squadId: "squad-1",
      name: "Night Owls",
      inviteCode: "FLOW-AB23",
      memberCount: 3,
      role: "owner",
      joinedAt: "2026-12-19T00:00:00.000Z",
    });
    expect(validateSquadName("A").ok).toBe(false);
    expect(validateSquadName(" Study Club ")).toEqual({ ok: true, name: "Study Club" });
    expect(memberCountLabel(3)).toBe("3 / 20");
  });

  it("explains a missing or offline API", () => {
    expect(apiStatusMessage("FlowState API is not configured. Set FLOWSTATE_API_URL in .env.")).toContain(
      "not configured",
    );
    expect(apiStatusMessage("Could not reach the FlowState API")).toContain("Could not reach");
  });
});

describe("bottom nav", () => {
  it("opens Social, hides Collection, and keeps History wired", () => {
    const html = renderToStaticMarkup(
      createElement(NavBarBottom, {
        nav: () => undefined,
        current: "leaderboard",
      }),
    );
    expect(html).toContain("Social");
    expect(html).toContain("History");
    expect(html).not.toContain("Squads");
    expect(html).not.toContain("Leaderboard");
    expect(html).not.toContain("Coming soon");
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain("Collection");
    expect(html).toContain('aria-current="page"');
  });
});
