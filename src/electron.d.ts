declare interface Window {
  electronAPI: {
    startSession: (payload: {
      sessionId: string;
      subjects: string[];
      todos: { text: string }[];
      allowed?: string[];
    }) => Promise<{ ok: boolean; expansion: "off" }>;
    endSession: (sessionId: string) => Promise<{ ok: boolean }>;
    classify: (payload: {
      subjects: string[];
      todos: { text: string }[];
      allowed?: string[];
      away?: boolean;
    }) => Promise<
      | { skipped: true }
      | {
          label: "on_task" | "off_task" | "ambiguous";
          confidence: number;
          reason: string;
          source: "embedding" | "fallback" | "head";
          fallbackStage: "domain" | "subject" | "todo" | "none" | null;
          stage: "embedding" | "head" | "cache" | "degraded";
        }
    >;
    getSidecarStatus: () => Promise<{
      state: "stopped" | "starting" | "ready" | "restarting" | "error";
      error: string | null;
      port: number | null;
      embedder: "ready" | "missing" | "checksum" | "unknown";
    }>;
    retrySidecar: () => Promise<{
      state: "stopped" | "starting" | "ready" | "restarting" | "error";
      error: string | null;
      port: number | null;
      embedder: "ready" | "missing" | "checksum" | "unknown";
    }>;
    onSidecarStatus: (
      callback: (status: {
        state: "stopped" | "starting" | "ready" | "restarting" | "error";
        error: string | null;
        port: number | null;
        embedder: "ready" | "missing" | "checksum" | "unknown";
      }) => void,
    ) => () => void;
    setMiniMode: () => Promise<void>;
    setExpandMode: () => Promise<void>;
    signUp: (email: string, password: string) => Promise<{ userSub: string }>;
    confirmSignUp: (email: string, code: string) => Promise<any>;
    signIn: (email: string, password: string) => Promise<{ email: string }>;
    getSession: () => Promise<{ email: string; hasSession: boolean } | null>;
    signOut: () => Promise<void>;
    getOnboardingCompleted: (userId: string) => Promise<boolean>;
    setOnboardingCompleted: (userId: string) => Promise<void>;
    getPlatform: () => Promise<NodeJS.Platform>;
    checkScreenAccess: () => Promise<
      "granted" | "denied" | "not-determined" | "restricted" | "unknown"
    >;
    openScreenSettings: () => Promise<void>;
    getUserProfile: (
      userId: string,
    ) => Promise<{ ok: boolean; profile: any | null; error?: string }>;
    createUserProfile: (
      profile: any,
    ) => Promise<{ ok: boolean; error?: string }>;
    updateUserStats: (payload: any) => Promise<{ ok: boolean; error?: string }>;
    saveSession: (payload: any) => Promise<{ ok: boolean; error?: string }>;
    getRecentSessions: (
      userId: string,
      length: number,
    ) => Promise<{ ok: boolean; sessions: any[]; error?: string }>;
    getSessions: (
      userId: string,
    ) => Promise<{ ok: boolean; sessions: any[]; error?: string }>;
    getTodaySessions: (
      userId: string,
    ) => Promise<{ ok: boolean; sessions: any[]; error?: string }>;
    updateUserSubjects: (payload: any) => Promise<{ ok: boolean; error?: string }>;
    getIdleTime: () => Promise<number>;
    getAllowedApps: () => Promise<string[]>;
    setAllowedApps: (apps: string[]) => Promise<string[]>;
  };
}
