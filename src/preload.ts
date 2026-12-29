import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  classify: (payload: any) => ipcRenderer.invoke("session:classify", payload),
  startSession: (payload: {
    sessionId: string;
    subjects: string[];
    todos: { text: string }[];
    allowed?: string[];
  }) => ipcRenderer.invoke("session:start", payload),
  endSession: (sessionId: string) => ipcRenderer.invoke("session:end", sessionId),
  setMiniMode: () => ipcRenderer.invoke("window:mini"),
  setExpandMode: () => ipcRenderer.invoke("window:expand"),
  getFocusWaveHidden: () => ipcRenderer.invoke("focusWave:getHidden"),
  setFocusWaveHidden: (hidden: boolean) => ipcRenderer.invoke("focusWave:setHidden", hidden),
  hideFocusWaveIndicator: () => ipcRenderer.invoke("focusWave:hideFromIndicator"),
  setFocusWaveSession: (payload: { active: boolean; mood?: string }) =>
    ipcRenderer.invoke("focusWave:session", payload),
  setFocusWaveMood: (mood: string) => ipcRenderer.invoke("focusWave:setMood", mood),
  onFocusWaveState: (callback: (state: { mood: string }) => void) => {
    const listener = (_event: unknown, state: { mood: string }) => callback(state);
    ipcRenderer.on("focusWave:state", listener);
    return () => ipcRenderer.removeListener("focusWave:state", listener);
  },
  onFocusWaveHidden: (callback: (hidden: boolean) => void) => {
    const listener = (_event: unknown, hidden: boolean) => callback(hidden);
    ipcRenderer.on("focusWave:hidden", listener);
    return () => ipcRenderer.removeListener("focusWave:hidden", listener);
  },
  signUp: (email: string, password: string) =>
    ipcRenderer.invoke("auth:signUp", { email, password }),
  confirmSignUp: (email: string, code: string) =>
    ipcRenderer.invoke("auth:confirmSignUp", { email, code }),
  signIn: (email: string, password: string) =>
    ipcRenderer.invoke("auth:signIn", { email, password }),
  getSession: () => ipcRenderer.invoke("auth:getSession"),
  signOut: () => ipcRenderer.invoke("auth:signOut"),
  forgotPassword: (email: string) => ipcRenderer.invoke("auth:forgotPassword", email),
  confirmPassword: (email: string, code: string, password: string) =>
    ipcRenderer.invoke("auth:confirmPassword", { email, code, password }),
  openExternal: (url: string) => ipcRenderer.invoke("shell:openExternal", url),
  getOnboardingCompleted: (userId: string) =>
    ipcRenderer.invoke("onboarding:getCompleted", userId),
  setOnboardingCompleted: (userId: string) =>
    ipcRenderer.invoke("onboarding:setCompleted", userId),
  getPlatform: () => ipcRenderer.invoke("permissions:getPlatform"),
  checkScreenAccess: () => ipcRenderer.invoke("permissions:checkScreenAccess"),
  openScreenSettings: () =>
    ipcRenderer.invoke("permissions:openScreenSettings"),
  getUserProfile: () => ipcRenderer.invoke("api:getUserProfile"),
  claimUsername: (username: string) => ipcRenderer.invoke("api:claimUsername", username),
  saveSession: (result: Record<string, unknown>) => ipcRenderer.invoke("api:saveSession", result),
  getRecentSessions: (length: number) => ipcRenderer.invoke("api:getRecentSessions", length),
  getSessions: () => ipcRenderer.invoke("api:getSessions"),
  getSessionsPage: (limit?: number, nextToken?: string | null, span?: { startKey: string; endKey: string } | null) =>
    ipcRenderer.invoke("api:getSessionsPage", { limit, nextToken, span }),
  getSessionsInRange: (startKey: string, endKey: string) =>
    ipcRenderer.invoke("api:getSessionsInRange", { startKey, endKey }),
  getHeatmapSessions: () => ipcRenderer.invoke("api:getHeatmapSessions"),
  deleteSessionHistory: () => ipcRenderer.invoke("api:deleteSessionHistory"),
  deleteAccount: () => ipcRenderer.invoke("api:deleteAccount"),
  getTodaySessions: () => ipcRenderer.invoke("api:getTodaySessions"),
  updateUserSubjects: (subjects: string[]) => ipcRenderer.invoke("api:updateUserSubjects", subjects),
  updateUserTodos: (todos: unknown[]) => ipcRenderer.invoke("api:updateUserTodos", todos),
  getPublicProfile: (username: string) => ipcRenderer.invoke("api:getPublicProfile", username),
  followUser: (username: string) => ipcRenderer.invoke("api:followUser", username),
  unfollowUser: (username: string) => ipcRenderer.invoke("api:unfollowUser", username),
  getFollowingLeaderboard: () => ipcRenderer.invoke("api:getFollowingLeaderboard"),
  getFollowersLeaderboard: () => ipcRenderer.invoke("api:getFollowersLeaderboard"),
  createSquad: (name: string) => ipcRenderer.invoke("api:createSquad", name),
  joinSquad: (inviteCode: string) => ipcRenderer.invoke("api:joinSquad", inviteCode),
  leaveSquad: (squadId: string) => ipcRenderer.invoke("api:leaveSquad", squadId),
  getSquads: () => ipcRenderer.invoke("api:getSquads"),
  getSquadLeaderboard: (squadId: string) => ipcRenderer.invoke("api:getSquadLeaderboard", squadId),
  saveAvatar: (bytes: ArrayBuffer) => ipcRenderer.invoke("api:saveAvatar", bytes),
  deleteAvatar: () => ipcRenderer.invoke("api:deleteAvatar"),
  getIdleTime: () => ipcRenderer.invoke("system:getIdleTime"),
  getAllowedApps: () => ipcRenderer.invoke("settings:getAllowedApps"),
  setAllowedApps: (apps: string[]) =>
    ipcRenderer.invoke("settings:setAllowedApps", apps),
  getSidecarStatus: () => ipcRenderer.invoke("sidecar:getStatus"),
  retrySidecar: () => ipcRenderer.invoke("sidecar:retry"),
  onSidecarStatus: (callback: (status: unknown) => void) => {
    const listener = (_event: unknown, status: unknown) => callback(status);
    ipcRenderer.on("sidecar:status", listener);
    return () => ipcRenderer.removeListener("sidecar:status", listener);
  },
});

const markPlatform = () => {
  document.documentElement.dataset.platform = process.platform;
};
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", markPlatform);
} else {
  markPlatform();
}
