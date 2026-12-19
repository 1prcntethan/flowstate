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
  signUp: (email: string, password: string) =>
    ipcRenderer.invoke("auth:signUp", { email, password }),
  confirmSignUp: (email: string, code: string) =>
    ipcRenderer.invoke("auth:confirmSignUp", { email, code }),
  signIn: (email: string, password: string) =>
    ipcRenderer.invoke("auth:signIn", { email, password }),
  getSession: () => ipcRenderer.invoke("auth:getSession"),
  signOut: () => ipcRenderer.invoke("auth:signOut"),
  getOnboardingCompleted: (userId: string) =>
    ipcRenderer.invoke("onboarding:getCompleted", userId),
  setOnboardingCompleted: (userId: string) =>
    ipcRenderer.invoke("onboarding:setCompleted", userId),
  getPlatform: () => ipcRenderer.invoke("permissions:getPlatform"),
  checkScreenAccess: () => ipcRenderer.invoke("permissions:checkScreenAccess"),
  openScreenSettings: () =>
    ipcRenderer.invoke("permissions:openScreenSettings"),
  getUserProfile: (userId: string) =>
    ipcRenderer.invoke("db:getUserProfile", userId),
  createUserProfile: (profile: any) =>
    ipcRenderer.invoke("db:createUserProfile", profile),
  updateUserStats: (payload: any) =>
    ipcRenderer.invoke("db:updateUserStats", payload),
  saveSession: (payload: any) => ipcRenderer.invoke("db:saveSession", payload),
  getRecentSessions: (userId: string, length: number) =>
    ipcRenderer.invoke("db:getRecentSessions", userId, length),
  getSessions: (userId: string) => ipcRenderer.invoke("db:getSessions", userId),
  getTodaySessions: (userId: string) =>
    ipcRenderer.invoke("db:getTodaySessions", userId),
  updateUserSubjects: (payload: any) => ipcRenderer.invoke("db:updateUserSubjects", payload),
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
