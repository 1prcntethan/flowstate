import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import type { User, TodoItem } from "../types";
import { readTodos } from "../todos";

type AuthContextValue = {
  user: User | null;
  authChecked: boolean;
  hasCompletedOnboarding: boolean;
  onboardingChecked: boolean;
  isCompletingSignup: boolean;
  bootError: string | null;
  login: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<{ userSub: string }>;
  confirmSignUp: (email: string, code: string) => Promise<void>;
  beginCompletingSignup: () => void;
  resendSignUp: (email: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  confirmPassword: (email: string, code: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  updateCoins: (delta: number) => Promise<void>;
  setCoins: (coins: number) => void;
  refreshProfile: () => Promise<void>;
  updateSubjects: (update: React.SetStateAction<string[]>) => Promise<boolean>;
  updateTodos: (todos: TodoItem[]) => Promise<boolean>;
  applyAvatarUrl: (avatarUrl: string | null) => void;
  applyProfile: (profile: Record<string, unknown>) => void;
  retryBoot: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const DEFAULT_SUBJECTS = [
  "Math",
  "Science",
  "CS",
  "English",
  "History",
  "Language",
];

function userFromProfile(email: string, profile: Record<string, unknown> | null | undefined): User {
  const normalized = email.trim().toLowerCase();
  const subjects = Array.isArray(profile?.subjects)
    ? profile.subjects.filter((item): item is string => typeof item === "string")
    : DEFAULT_SUBJECTS;
  const username = typeof profile?.username === "string" && profile.username ? profile.username : null;
  const avatarUrl =
    typeof profile?.avatarUrl === "string" && profile.avatarUrl.startsWith("https://") ? profile.avatarUrl : null;
  const usernameChangedAt =
    typeof profile?.usernameChangedAt === "string" && profile.usernameChangedAt ? profile.usernameChangedAt : null;
  return {
    id: normalized,
    name: username ?? normalized,
    username,
    coins: typeof profile?.coins === "number" ? profile.coins : 0,
    streak: typeof profile?.streak === "number" ? profile.streak : 0,
    subjects: subjects.length > 0 ? subjects : DEFAULT_SUBJECTS,
    avatarUrl,
    usernameChangedAt,
    todos: readTodos(profile?.todos),
  };
}

async function fetchUser(email: string): Promise<User> {
  const result = await window.electronAPI.getUserProfile();
  if (!result.ok) throw new Error(result.error ?? "Could not load your profile.");
  return userFromProfile(email, result.profile);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState(false);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [isCompletingSignup, setIsCompletingSignup] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const boot = async () => {
    setBootError(null);
    try {
      const session = await window.electronAPI.getSession();
      if (session) {
        setUser(await fetchUser(session.email));
        const completed = await window.electronAPI.getOnboardingCompleted(session.email);
        setHasCompletedOnboarding(completed);
      } else {
        setUser(null);
        setHasCompletedOnboarding(false);
      }
    } catch (error) {
      setUser(null);
      setBootError(error instanceof Error ? error.message : "Could not restore your session.");
    } finally {
      setAuthChecked(true);
      setOnboardingChecked(true);
    }
  };

  useEffect(() => {
    void boot();
  }, []);

  const login = async (email: string, password: string) => {
    await window.electronAPI.signIn(email, password);
    try {
      setUser(await fetchUser(email));
      const completed = await window.electronAPI.getOnboardingCompleted(email);
      setHasCompletedOnboarding(completed);
    } catch (error) {
      await window.electronAPI.signOut();
      setUser(null);
      throw error;
    }
  };

  const signUp = (email: string, password: string) =>
    window.electronAPI.signUp(email, password);

  const confirmSignUp = async (email: string, code: string) => {
    await window.electronAPI.confirmSignUp(email, code);
  };

  const beginCompletingSignup = () => {
    setIsCompletingSignup(true);
  };

  const resendSignUp = (email: string) => window.electronAPI.resendSignUp(email);

  const forgotPassword = (email: string) => window.electronAPI.forgotPassword(email);

  const confirmPassword = (email: string, code: string, password: string) =>
    window.electronAPI.confirmPassword(email, code, password);

  const signOut = async () => {
    await window.electronAPI.signOut();
    setUser(null);
    setIsCompletingSignup(false);
    setBootError(null);
  };

  const completeOnboarding = async () => {
    if (!user) return;
    await window.electronAPI.setOnboardingCompleted(user.id);
    setHasCompletedOnboarding(true);
    setIsCompletingSignup(false);
  };

  const updateCoins = async (delta: number) => {
    if (!user) return;
    setUser((prev) => (prev ? { ...prev, coins: prev.coins + delta } : prev));
  };

  const setCoins = (coins: number) => {
    setUser((prev) => (prev ? { ...prev, coins } : prev));
  };

  const applyProfile = (profile: Record<string, unknown>) => {
    setUser((prev) =>
      prev
        ? userFromProfile(prev.id, {
            subjects: profile.subjects ?? prev.subjects,
            username: profile.username ?? prev.username,
            coins: profile.coins ?? prev.coins,
            streak: profile.streak ?? prev.streak,
            avatarUrl: profile.avatarUrl ?? prev.avatarUrl,
            usernameChangedAt: profile.usernameChangedAt ?? prev.usernameChangedAt,
            todos: profile.todos ?? prev.todos,
          })
        : prev,
    );
  };

  const refreshProfile = async () => {
    if (!user) return;
    setUser(await fetchUser(user.id));
  };

  const applyAvatarUrl = (avatarUrl: string | null) => {
    setUser((prev) => (prev ? { ...prev, avatarUrl } : prev));
  };

  const updateSubjects = async (
    update: string[] | ((prev: string[]) => string[]),
  ) => {
    if (!user) return false;
    const previous = user.subjects;
    const next = typeof update === "function" ? update(user.subjects) : update;
    setUser((prev) => (prev ? { ...prev, subjects: next } : prev));

    const { ok } = await window.electronAPI.updateUserSubjects(next);
    if (!ok) {
      setUser((prev) => (prev ? { ...prev, subjects: previous } : prev));
      return false;
    }
    return true;
  };

  const updateTodos = async (todos: TodoItem[]) => {
    if (!user) return false;
    const previous = user.todos;
    setUser((prev) => (prev ? { ...prev, todos } : prev));
    const { ok } = await window.electronAPI.updateUserTodos(todos);
    if (!ok) {
      setUser((prev) => (prev ? { ...prev, todos: previous } : prev));
      return false;
    }
    return true;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authChecked,
        hasCompletedOnboarding,
        onboardingChecked,
        isCompletingSignup,
        bootError,
        login,
        signUp,
        confirmSignUp,
        beginCompletingSignup,
        resendSignUp,
        forgotPassword,
        confirmPassword,
        signOut,
        completeOnboarding,
        updateCoins,
        setCoins,
        refreshProfile,
        updateSubjects,
        updateTodos,
        applyAvatarUrl,
        applyProfile,
        retryBoot: boot,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
