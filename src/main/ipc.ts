import { ipcMain, shell } from "electron";
import { readScreenAccessStatus } from "./screenAccess";
import { store } from "./store";
import { setMiniWindow, setExpandWindow } from "./windows";
import { getSidecarStatus, retrySidecar } from "./sidecar";
import { getSystemIdleTime, classifySession, startTrackedSession, endTrackedSession } from "./tracker";
import { signUp, confirmSignUp, resendSignUp, signIn, getSession, storedEmail, signOut, forgotPassword, confirmPassword } from "./auth";
import { normalizeAllowedApps } from "../allowedApps";
import {
  clearPendingSession,
  isPermanentSessionRejection,
  prunePendingSessions,
  retryPendingSessions,
  writePendingSession,
} from "./pendingSession";
import {
  clearActiveSessionCheckpoint,
  clearLocalSessionDraftsForUser,
  pruneActiveSessionCheckpoints,
  recoverActiveSessionCheckpoint,
  writeActiveSessionCheckpoint,
} from "./sessionCheckpoint";
import {
  claimUsername,
  createSquad,
  deleteAccount,
  deleteAvatar,
  deleteSessionHistory,
  followUser,
  getFollowersLeaderboard,
  getFollowingLeaderboard,
  getHeatmapSessions,
  getPublicProfile,
  getRecentSessions,
  getSessions,
  getSessionsInRange,
  getSessionsPage,
  getSquadLeaderboard,
  getSquads,
  getTodaySessions,
  getUserProfile,
  joinSquad,
  leaveSquad,
  saveAvatar,
  saveSession,
  unfollowUser,
  reportUser,
  blockUser,
  unblockUser,
  updateUserSubjects,
  updateUserTodos,
} from "./apiClient";

export function registerIpc() {
  ipcMain.handle("sidecar:getStatus", () => getSidecarStatus());

  ipcMain.handle("sidecar:retry", () => retrySidecar());

  ipcMain.handle("system:getIdleTime", () => getSystemIdleTime());

  ipcMain.handle("window:mini", () => {
    setMiniWindow();
  });

  ipcMain.handle("window:expand", () => {
    setExpandWindow();
  });

  ipcMain.handle(
    "session:start",
    (
      _,
      payload: {
        sessionId: string;
        subjects: string[];
        todos: { text: string }[];
        allowed?: string[];
      },
    ) => startTrackedSession(payload),
  );

  ipcMain.handle("session:end", (_, sessionId: string) => endTrackedSession(sessionId));

  ipcMain.handle("session:checkpoint", async (_, payload: Record<string, unknown>) => {
    const email = (await getSession())?.email ?? storedEmail();
    if (!email || !payload || typeof payload !== "object") return { ok: false };
    writeActiveSessionCheckpoint(email, payload, store);
    return { ok: true };
  });

  ipcMain.handle(
    "session:classify",
    (
      _,
      payload: {
        subjects: string[];
        todos: { text: string }[];
        allowed?: string[];
        away?: boolean;
      },
    ) => classifySession(payload),
  );

  ipcMain.handle("settings:getAllowedApps", () => {
    const stored = store.get("allowedApps", []);
    return normalizeAllowedApps(Array.isArray(stored) ? stored : []);
  });

  ipcMain.handle("settings:setAllowedApps", (_, apps: unknown) => {
    const cleaned = normalizeAllowedApps(Array.isArray(apps) ? apps : []);
    store.set("allowedApps", cleaned);
    return cleaned;
  });

  ipcMain.handle("onboarding:getCompleted", (_, userId: string) =>
    store.get(`onboardingCompleted:${userId}`, false),
  );

  ipcMain.handle("onboarding:setCompleted", (_, userId: string) =>
    store.set(`onboardingCompleted:${userId}`, true),
  );

  ipcMain.handle("permissions:getPlatform", () => process.platform);

  ipcMain.handle("permissions:checkScreenAccess", () => readScreenAccessStatus());

  ipcMain.handle("permissions:openScreenSettings", () => {
    if (process.platform === "win32") {
      return shell.openExternal("ms-settings:privacy");
    }
    return shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  });

  ipcMain.handle("shell:openExternal", (_, url: unknown) => {
    if (typeof url !== "string") return;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== "https:") return;
    if (parsed.hostname !== "getflowstate.org" && parsed.hostname !== "www.getflowstate.org") return;
    return shell.openExternal(parsed.toString());
  });

  ipcMain.handle("auth:signUp", (_, { email, password }) =>
    signUp(email, password),
  );

  ipcMain.handle("auth:confirmSignUp", (_, { email, code }) =>
    confirmSignUp(email, code),
  );

  ipcMain.handle("auth:resendSignUp", (_, email: string) => resendSignUp(email));

  ipcMain.handle("auth:signIn", async (_, { email, password }) => {
    const result = await signIn(email, password);
    prunePendingSessions(store);
    pruneActiveSessionCheckpoints(store);
    recoverActiveSessionCheckpoint(email, store);
    await retryPendingSessions(email, saveSession, store);
    return result;
  });

  ipcMain.handle("auth:getSession", async () => {
    const session = await getSession();
    if (session) {
      prunePendingSessions(store);
      pruneActiveSessionCheckpoints(store);
      recoverActiveSessionCheckpoint(session.email, store);
      await retryPendingSessions(session.email, saveSession, store);
    }
    return session;
  });

  ipcMain.handle("auth:signOut", () => {
    signOut();
  });

  ipcMain.handle("auth:forgotPassword", (_, email: string) => forgotPassword(email));

  ipcMain.handle("auth:confirmPassword", (_, payload: { email: string; code: string; password: string }) =>
    confirmPassword(payload.email, payload.code, payload.password),
  );

  ipcMain.handle("api:getUserProfile", () => getUserProfile());

  ipcMain.handle("api:claimUsername", (_, username: string) => claimUsername(username));

  ipcMain.handle("api:saveSession", async (_, result: Record<string, unknown>) => {
    const email = (await getSession())?.email ?? storedEmail();
    if (email) {
      writePendingSession(email, result, store);
      clearActiveSessionCheckpoint(store, email);
    }
    const saved = await saveSession(result);
    if (email && (saved.ok || isPermanentSessionRejection(saved.status))) {
      const clientSessionId = typeof result.clientSessionId === "string" ? result.clientSessionId : undefined;
      clearPendingSession(email, clientSessionId, store);
    }
    return saved;
  });

  ipcMain.handle("api:getRecentSessions", (_, length: number) => getRecentSessions(length));

  ipcMain.handle("api:getSessions", () => getSessions());

  ipcMain.handle(
    "api:getSessionsPage",
    (
      _,
      payload: {
        limit?: number;
        nextToken?: string | null;
        span?: { startKey: string; endKey: string } | null;
      } = {},
    ) => getSessionsPage(payload.limit, payload.nextToken, payload.span),
  );

  ipcMain.handle("api:getSessionsInRange", (_, payload: { startKey?: string; endKey?: string } = {}) =>
    getSessionsInRange(String(payload.startKey ?? ""), String(payload.endKey ?? "")),
  );

  ipcMain.handle("api:getHeatmapSessions", () => getHeatmapSessions());

  ipcMain.handle("api:deleteSessionHistory", async () => {
    const email = (await getSession())?.email ?? storedEmail();
    const result = await deleteSessionHistory();
    if (result.ok && email) clearLocalSessionDraftsForUser(email, store);
    return result;
  });

  ipcMain.handle("api:deleteAccount", async () => {
    const email = (await getSession())?.email ?? storedEmail();
    const result = await deleteAccount();
    if (result.ok && email) clearLocalSessionDraftsForUser(email, store);
    return result;
  });

  ipcMain.handle("api:getTodaySessions", () => getTodaySessions());

  ipcMain.handle("api:updateUserSubjects", (_, subjects: string[]) => updateUserSubjects(subjects));

  ipcMain.handle("api:updateUserTodos", (_, todos: unknown[]) => updateUserTodos(todos));

  ipcMain.handle("api:getPublicProfile", (_, username: string) => getPublicProfile(username));

  ipcMain.handle("api:followUser", (_, username: string) => followUser(username));

  ipcMain.handle("api:unfollowUser", (_, username: string) => unfollowUser(username));

  ipcMain.handle("api:reportUser", (_, payload: { username: string; reason: string; note?: string; squadId?: string }) =>
    reportUser(payload),
  );

  ipcMain.handle("api:blockUser", (_, username: string) => blockUser(username));

  ipcMain.handle("api:unblockUser", (_, username: string) => unblockUser(username));

  ipcMain.handle("api:getFollowingLeaderboard", () => getFollowingLeaderboard());

  ipcMain.handle("api:getFollowersLeaderboard", () => getFollowersLeaderboard());

  ipcMain.handle("api:createSquad", (_, name: string) => createSquad(name));

  ipcMain.handle("api:joinSquad", (_, inviteCode: string) => joinSquad(inviteCode));

  ipcMain.handle("api:leaveSquad", (_, squadId: string) => leaveSquad(squadId));

  ipcMain.handle("api:getSquads", () => getSquads());

  ipcMain.handle("api:getSquadLeaderboard", (_, squadId: string) => getSquadLeaderboard(squadId));

  ipcMain.handle("api:saveAvatar", (_, bytes: unknown) => saveAvatar(bytes));

  ipcMain.handle("api:deleteAvatar", () => deleteAvatar());
}
