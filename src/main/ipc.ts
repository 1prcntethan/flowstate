import { ipcMain, systemPreferences, shell } from "electron";
import { store } from "./store";
import { setMiniWindow, setExpandWindow } from "./windows";
import { getSidecarStatus, retrySidecar } from "./sidecar";
import { getSystemIdleTime, classifySession, startTrackedSession, endTrackedSession } from "./tracker";
import { signUp, confirmSignUp, signIn, getSession, signOut } from "./auth";
import { normalizeAllowedApps } from "../allowedApps";
import {
  getUserProfile,
  createUserProfile,
  updateUserStats,
  saveSession,
  getRecentSessions,
  getSessions,
  getTodaySessions,
  updateUserSubjects,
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

  ipcMain.handle("permissions:checkScreenAccess", () => {
    if (process.platform !== "darwin") return "granted"; // not applicable elsewhere
    return systemPreferences.getMediaAccessStatus("screen");
  });

  ipcMain.handle("permissions:openScreenSettings", () => {
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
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

  ipcMain.handle("db:getUserProfile", (_, userId: string) =>
    getUserProfile(userId),
  );

  ipcMain.handle("db:createUserProfile", (_, profile: any) =>
    createUserProfile(profile),
  );

  ipcMain.handle(
    "db:updateUserStats",
    (_, payload: any) => updateUserStats(payload),
  );

  ipcMain.handle("db:saveSession", (_, payload: any) => saveSession(payload));

  ipcMain.handle(
    "db:getRecentSessions",
    (_, userId: string, length: number) => getRecentSessions(userId, length),
  );

  ipcMain.handle("db:getSessions", (_, userId: string) => getSessions(userId));

  ipcMain.handle("db:getTodaySessions", (_, userId: string) =>
    getTodaySessions(userId),
  );

  ipcMain.handle("db:updateUserSubjects", (_, payload: any) =>
    updateUserSubjects(payload),
  );
}
