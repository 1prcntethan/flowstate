import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import type { User } from "../types";

type AuthContextValue = {
  user: User | null;
  authChecked: boolean;
  hasCompletedOnboarding: boolean;
  onboardingChecked: boolean;
  isCompletingSignup: boolean;
  login: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<{ userSub: string }>;
  confirmSignUp: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  updateCoins: (delta: number) => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateSubjects: (update: React.SetStateAction<string[]>) => Promise<void>;
  applyAvatarUrl: (avatarUrl: string | null) => void;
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

async function fetchUser(email: string): Promise<User> {
  const normalized = email.trim().toLowerCase();
  const { profile } = await window.electronAPI.getUserProfile();
  const subjects = Array.isArray(profile?.subjects)
    ? profile.subjects.filter((item): item is string => typeof item === "string")
    : DEFAULT_SUBJECTS;
  const username = typeof profile?.username === "string" && profile.username ? profile.username : null;
  const avatarUrl =
    typeof profile?.avatarUrl === "string" && profile.avatarUrl.startsWith("https://") ? profile.avatarUrl : null;
  return {
    id: normalized,
    name: username ?? normalized,
    username,
    coins: typeof profile?.coins === "number" ? profile.coins : 0,
    streak: typeof profile?.streak === "number" ? profile.streak : 0,
    subjects: subjects.length > 0 ? subjects : DEFAULT_SUBJECTS,
    avatarUrl,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState(false);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [isCompletingSignup, setIsCompletingSignup] = useState(false);

  useEffect(() => {
    (async () => {
      const session = await window.electronAPI.getSession();

      if (session) {
        setUser(await fetchUser(session.email));
        const completed = await window.electronAPI.getOnboardingCompleted(
          session.email,
        );
        setHasCompletedOnboarding(completed);
      }
      // logged out / fresh device: no userId to key by, so just always show
      // the full flow — simpler than a separate device-level bucket for now.

      setAuthChecked(true);
      setOnboardingChecked(true);
    })();
  }, []);

  const login = async (email: string, password: string) => {
    await window.electronAPI.signIn(email, password);
    setUser(await fetchUser(email)); // real profile now, not a fake 0/0 placeholder
  };

  const signUp = (email: string, password: string) =>
    window.electronAPI.signUp(email, password);

  const confirmSignUp = async (email: string, code: string) => {
    await window.electronAPI.confirmSignUp(email, code);
    // handleVerify calls login() right after this, which flips `user` truthy —
    // this keeps App.tsx from bailing to Dashboard before ProfileSetup runs.
    setIsCompletingSignup(true);
  };

  const signOut = async () => {
    await window.electronAPI.signOut();
    setUser(null);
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
    if (!user) return;
    const next = typeof update === "function" ? update(user.subjects) : update;
    setUser((prev) => (prev ? { ...prev, subjects: next } : prev)); // optimistic

    const { ok } = await window.electronAPI.updateUserSubjects(next);
    if (!ok) {
      setUser((prev) => (prev ? { ...prev, subjects: user.subjects } : prev)); // revert
      console.error("Failed to sync subjects");
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authChecked,
        hasCompletedOnboarding,
        onboardingChecked,
        isCompletingSignup,
        login,
        signUp,
        confirmSignUp,
        signOut,
        completeOnboarding,
        updateCoins,
        refreshProfile,
        updateSubjects,
        applyAvatarUrl,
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
