import { useEffect, useState } from "react";
import "./index.css";
import Dashboard from "./pages/Dashboard";
import PreSession from "./pages/PreSession";
import ActiveSession from "./pages/ActiveSession";
import SessionEnd from "./pages/SessionEnd";
import Settings from "./pages/Settings";
import History from "./pages/History";
import Leaderboard from "./pages/Leaderboard";
import { SessionConfig } from "./types";
import { useTheme } from "./useTheme";
import type { User, TodoItem } from "./types";
import Onboarding from "./onboarding/Onboarding";
import { useAuth } from "./auth/AuthContext";
import styles from "./App.module.css";
import ModelStatusBanner from "./components/ModelStatusBanner";
import NavBarBottom from "./components/NavBarBottom";
import { useLiveStreak } from "./useLiveStreak";

export type Page =
  | "dashboard"
  | "presession"
  | "session"
  | "sessionend"
  | "settings"
  | "history"
  | "leaderboard";

// Shape passed from ActiveSession → SessionEnd
export type SessionResult = {
  subject: string;
  durationMinutes: number;
  noData: boolean;
  focusScore: number | null;
  pointsEarned: number;
  breakPenalty: number;
  onTaskCount: number;
  totalCaptures: number;
  breakMinutes: number;
  todos: TodoItem[];
  todosTotal: number;
  todosCompleted: number;
};

export default function App() {
  const {
    user,
    updateCoins,
    refreshProfile,
    authChecked,
    hasCompletedOnboarding,
    onboardingChecked,
    isCompletingSignup,
    updateSubjects,
  } = useAuth();
  const { themeId, setThemeId } = useTheme();
  const [page, setPage] = useState<Page>("dashboard");
  const [sessionConfig, setSessionConfig] = useState<SessionConfig | null>(
    null,
  );
  const [sessionResult, setSessionResult] = useState<SessionResult | null>(
    null,
  );
  const liveStreak = useLiveStreak(user?.id ?? "", page);

  useEffect(() => {
    if (!user) setPage("dashboard");
  }, [user]);

  const nav = (p: Page) => setPage(p);
  const showBottomNav =
    Boolean(user) &&
    hasCompletedOnboarding &&
    !isCompletingSignup &&
    (page === "dashboard" || page === "history" || page === "leaderboard" || page === "settings");
  const handleSessionEnd = async (result: SessionResult) => {
    console.log("attempt handle session end");
    setSessionResult(result);
    setPage("sessionend");

    if (result.noData) return;

    await updateCoins(result.pointsEarned);

    const saved = await window.electronAPI.saveSession({
      subject: result.subject,
      durationMinutes: result.durationMinutes,
      focusScore: result.focusScore,
      pointsEarned: result.pointsEarned,
      todosCompleted: result.todosCompleted,
    });
    if (!saved.ok) console.error("Failed to save session:", saved.error);
    await refreshProfile();
  };

  if (!authChecked || !onboardingChecked) return null;

  let content: React.ReactNode;

  if (!hasCompletedOnboarding || isCompletingSignup) {
    content = <Onboarding />; // brand new device — starts at Welcome
  } else if (!user) {
    content = <Onboarding startAt="auth" />; // seen this before, just needs to log in
  } else if (page === "dashboard") {
    content = <Dashboard nav={nav} user={user} streak={liveStreak} />;
  } else if (page === "presession") {
    content = (
      <PreSession
        nav={nav}
        onStart={setSessionConfig}
        subjects={user.subjects}
        setSubjects={updateSubjects}
      />
    );
  } else if (page === "session") {
    content = (
      <ActiveSession
        nav={nav}
        config={sessionConfig!}
        onEnd={handleSessionEnd}
      />
    );
  } else if (page === "sessionend") {
    content = (
      <SessionEnd
        nav={nav}
        subject={sessionResult?.subject ?? ""}
        durationMinutes={sessionResult?.durationMinutes ?? 0}
        noData={sessionResult?.noData ?? false}
        focusScore={sessionResult?.focusScore ?? null}
        pointsEarned={sessionResult?.pointsEarned ?? 0}
        breakPenalty={sessionResult?.breakPenalty ?? 0}
        onTaskCount={sessionResult?.onTaskCount ?? 0}
        totalCaptures={sessionResult?.totalCaptures ?? 0}
        breakMinutes={sessionResult?.breakMinutes ?? 0}
        todos={sessionResult?.todos ?? []}
        streak={user.streak}
      />
    );
  } else if (page === "history") {
    content = <History user={user} streak={liveStreak} />;
  } else if (page === "leaderboard") {
    content = <Leaderboard user={user} streak={liveStreak} />;
  } else if (page === "settings") {
    content = (
      <Settings
        nav={nav}
        user={user}
        subjects={user.subjects}
        setSubjects={updateSubjects}
      />
    );
  }

  return (
    <div className={styles.appShell}>
      <div className={styles.titlebar}>
        <img src="./logo512dark.svg" alt="Flowstate" />
      </div>
      <ModelStatusBanner />
      <div className={styles.pageContent}>{content}</div>
      {showBottomNav ? <NavBarBottom nav={nav} current={page} /> : null}
    </div>
  );
}
