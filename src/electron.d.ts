declare interface Window {
  electronAPI: {
    startSession: (payload: {
      sessionId: string;
      subjects: string[];
      todos: { text: string }[];
      allowed?: string[];
    }) => Promise<{ ok: boolean; expansion: "off" }>;
    endSession: (sessionId: string) => Promise<{ ok: boolean }>;
    checkpointSession: (payload: Record<string, unknown>) => Promise<{ ok: boolean }>;
    classify: (payload: {
      subjects: string[];
      todos: { text: string }[];
      allowed?: string[];
      away?: boolean;
    }) => Promise<
      | { skipped: true }
      | { unavailable: true }
      | {
          label: "on_task" | "off_task" | "ambiguous";
          confidence: number;
          reason: string;
          source: "embedding" | "fallback" | "head";
          fallbackStage: "domain" | "subject" | "todo" | "none" | null;
          stage: "embedding" | "head" | "cache" | "degraded";
          ocrBlocks: number | null;
          ocrWords: number | null;
          captureBlank: boolean;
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
    onSessionPower: (
      callback: (event: { action: "pause" | "continue" | "checkpoint" | "end-sleep"; endedAt?: string }) => void,
    ) => () => void;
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
    resendSignUp: (email: string) => Promise<void>;
    signIn: (email: string, password: string) => Promise<{ email: string }>;
    getSession: () => Promise<{ email: string; sub: string; hasSession: boolean } | null>;
    signOut: () => Promise<void>;
    forgotPassword: (email: string) => Promise<void>;
    confirmPassword: (email: string, code: string, password: string) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    getOnboardingCompleted: (userId: string) => Promise<boolean>;
    setOnboardingCompleted: (userId: string) => Promise<void>;
    getPlatform: () => Promise<NodeJS.Platform>;
    checkScreenAccess: () => Promise<
      "granted" | "denied" | "not-determined" | "restricted" | "unknown"
    >;
    openScreenSettings: () => Promise<void>;
    getUserProfile: () => Promise<{ ok: boolean; profile: Record<string, unknown> | null; error?: string }>;
    claimUsername: (
      username: string,
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    saveSession: (
      result: Record<string, unknown>,
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    getRecentSessions: (
      length: number,
    ) => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; error?: string }>;
    getSessions: () => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; error?: string }>;
    getSessionsPage: (
      limit?: number,
      nextToken?: string | null,
      span?: { startKey: string; endKey: string } | null,
    ) => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; nextToken: string | null; error?: string }>;
    getSessionsInRange: (
      startKey: string,
      endKey: string,
    ) => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; error?: string }>;
    getHeatmapSessions: () => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; error?: string }>;
    deleteSessionHistory: () => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    deleteAccount: () => Promise<{ ok: boolean; deleted?: boolean; error?: string }>;
    getTodaySessions: () => Promise<{ ok: boolean; sessions: Record<string, unknown>[]; error?: string }>;
    updateUserSubjects: (
      subjects: string[],
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    updateUserTodos: (
      todos: unknown[],
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    getPublicProfile: (
      username: string,
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    followUser: (
      username: string,
    ) => Promise<{ ok: boolean; result?: { username: string; following: boolean }; error?: string }>;
    unfollowUser: (
      username: string,
    ) => Promise<{ ok: boolean; result?: { username: string; following: boolean }; error?: string }>;
    reportUser: (payload: {
      username: string;
      reason: string;
      note?: string;
      squadId?: string;
    }) => Promise<{ ok: boolean; result?: { reported: boolean }; error?: string }>;
    blockUser: (
      username: string,
    ) => Promise<{ ok: boolean; result?: { username: string; blocked: boolean }; error?: string }>;
    unblockUser: (
      username: string,
    ) => Promise<{ ok: boolean; result?: { username: string; blocked: boolean }; error?: string }>;
    getFollowingLeaderboard: () => Promise<{
      ok: boolean;
      entries: Array<{
        username: string | null;
        todayMinutes: number;
        weekMinutes: number;
        streak: number;
        studiedToday: boolean;
        lastStudiedAt: string | null;
        isSelf: boolean;
        dailyRollup: Record<string, { minutes: number; sessions: number; focusSum: number; gradeSum: number }>;
        recentSubjects: string[];
        subjectMinutes: Record<string, number>;
        subjectDaily: Record<string, Record<string, number>>;
        avatarUrl: string | null;
      }>;
      error?: string;
    }>;
    getFollowersLeaderboard: () => Promise<{
      ok: boolean;
      entries: Array<{
        username: string | null;
        todayMinutes: number;
        weekMinutes: number;
        streak: number;
        studiedToday: boolean;
        lastStudiedAt: string | null;
        isSelf: boolean;
        isFollowing: boolean;
        dailyRollup: Record<string, { minutes: number; sessions: number; focusSum: number; gradeSum: number }>;
        recentSubjects: string[];
        subjectMinutes: Record<string, number>;
        subjectDaily: Record<string, Record<string, number>>;
        avatarUrl: string | null;
      }>;
      error?: string;
    }>;
    createSquad: (name: string) => Promise<{
      ok: boolean;
      squad?: {
        squadId: string;
        name: string;
        inviteCode: string;
        memberCount: number;
        role?: string;
        joinedAt?: string | null;
      };
      error?: string;
    }>;
    joinSquad: (inviteCode: string) => Promise<{
      ok: boolean;
      squad?: {
        squadId: string;
        name: string;
        inviteCode: string;
        memberCount: number;
        role?: string;
        joinedAt?: string | null;
      };
      error?: string;
    }>;
    leaveSquad: (
      squadId: string,
    ) => Promise<{ ok: boolean; result?: { squadId: string; left: boolean }; error?: string }>;
    getSquads: () => Promise<{
      ok: boolean;
      squads: Array<{
        squadId: string;
        name: string;
        inviteCode: string;
        memberCount: number;
        role: string;
        joinedAt: string | null;
      }>;
      error?: string;
    }>;
    getSquadLeaderboard: (squadId: string) => Promise<{
      ok: boolean;
      squad: {
        squadId: string;
        name: string;
        inviteCode: string;
        memberCount: number;
      } | null;
      members: Array<{
        username: string | null;
        todayMinutes: number;
        weekMinutes: number;
        streak: number;
        studiedToday: boolean;
        lastStudiedAt: string | null;
        isSelf: boolean;
        dailyRollup: Record<string, { minutes: number; sessions: number; focusSum: number; gradeSum: number }>;
        recentSubjects: string[];
        subjectMinutes: Record<string, number>;
        subjectDaily: Record<string, Record<string, number>>;
        avatarUrl: string | null;
      }>;
      error?: string;
    }>;
    saveAvatar: (
      bytes: ArrayBuffer,
    ) => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    deleteAvatar: () => Promise<{ ok: boolean; profile?: Record<string, unknown>; error?: string }>;
    getIdleTime: () => Promise<number>;
    getAllowedApps: () => Promise<string[]>;
    setAllowedApps: (apps: string[]) => Promise<string[]>;
  };
}
