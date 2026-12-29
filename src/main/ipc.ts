import { ipcMain, shell } from "electron";
import { readScreenAccessStatus } from "./screenAccess";
import { store } from "./store";
import { setMiniWindow, setExpandWindow, getMainWindow } from "./windows";
import {
  hideFocusWaveIndicator,
  readIndicatorHidden,
  setFocusWaveHidden,
  setFocusWaveMiniMode,
  setFocusWaveMood,
  setFocusWaveSession,
  withIndicatorHiddenForCapture,
} from "./focusWaveWindow";
import { getSidecarStatus, retrySidecar } from "./sidecar";
import { getSystemIdleTime, classifySession, startTrackedSession, endTrackedSession } from "./tracker";
import { signUp, confirmSignUp, signIn, getSession, signOut, forgotPassword, confirmPassword } from "./auth";
import { normalizeAllowedApps } from "../allowedApps";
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
  updateUserSubjects,
  updateUserTodos,
} from "./apiClient";

export function registerIpc() {
  ipcMain.handle("sidecar:getStatus", () => getSidecarStatus());

  ipcMain.handle("sidecar:retry", () => retrySidecar());

  ipcMain.handle("system:getIdleTime", () => getSystemIdleTime());

  ipcMain.handle("window:mini", () => {
    setMiniWindow();
    setFocusWaveMiniMode(true);
  });

  ipcMain.handle("window:expand", () => {
    setExpandWindow();
    setFocusWaveMiniMode(false);
  });

  ipcMain.handle("focusWave:getHidden", () => readIndicatorHidden());

  ipcMain.handle("focusWave:setHidden", (_, hidden: unknown) => {
    const next = setFocusWaveHidden(hidden === true);
    getMainWindow()?.webContents.send("focusWave:hidden", next);
    return next;
  });

  ipcMain.handle("focusWave:hideFromIndicator", () => {
    const next = hideFocusWaveIndicator();
    getMainWindow()?.webContents.send("focusWave:hidden", next);
    return next;
  });

  ipcMain.handle(
    "focusWave:session",
    (_, payload: { active?: unknown; mood?: unknown } = {}) => {
      setFocusWaveSession(payload.active === true, payload.mood);
    },
  );

  ipcMain.handle("focusWave:setMood", (_, mood: unknown) => setFocusWaveMood(mood));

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
    ) => withIndicatorHiddenForCapture(() => classifySession(payload)),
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

  ipcMain.handle("auth:signIn", (_, { email, password }) =>
    signIn(email, password),
  );

  ipcMain.handle("auth:getSession", () => getSession());

  ipcMain.handle("auth:signOut", () => signOut());

  ipcMain.handle("auth:forgotPassword", (_, email: string) => forgotPassword(email));

  ipcMain.handle("auth:confirmPassword", (_, payload: { email: string; code: string; password: string }) =>
    confirmPassword(payload.email, payload.code, payload.password),
  );

  ipcMain.handle("api:getUserProfile", () => getUserProfile());

  ipcMain.handle("api:claimUsername", (_, username: string) => claimUsername(username));

  ipcMain.handle("api:saveSession", (_, result: Record<string, unknown>) => saveSession(result));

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

  ipcMain.handle("api:deleteSessionHistory", () => deleteSessionHistory());

  ipcMain.handle("api:deleteAccount", () => deleteAccount());

  ipcMain.handle("api:getTodaySessions", () => getTodaySessions());

  ipcMain.handle("api:updateUserSubjects", (_, subjects: string[]) => updateUserSubjects(subjects));

  ipcMain.handle("api:updateUserTodos", (_, todos: unknown[]) => updateUserTodos(todos));

  ipcMain.handle("api:getPublicProfile", (_, username: string) => getPublicProfile(username));

  ipcMain.handle("api:followUser", (_, username: string) => followUser(username));

  ipcMain.handle("api:unfollowUser", (_, username: string) => unfollowUser(username));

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
