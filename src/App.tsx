import { useCallback, useEffect, useRef, useState } from "react";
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
import type { TodoItem } from "./types";
import Onboarding from "./onboarding/Onboarding";
import { useAuth } from "./auth/AuthContext";
import styles from "./App.module.css";
import ModelStatusBanner from "./components/ModelStatusBanner";
import NavBarBottom from "./components/NavBarBottom";
import { resetTodosForNextSession } from "./todos";
import StartupIntro, { useIntroBoot, useStartupIntro } from "./components/StartupIntro";
import SessionStartTransition from "./components/SessionStartTransition";
import { introHidesTitleLogo } from "./startupIntro";
import { armSessionStart, finishSessionStart } from "./sessionStart";

export type Page =
  | "dashboard"
  | "presession"
  | "session"
  | "sessionend"
  | "settings"
  | "history"
  | "leaderboard";

export function BootErrorScreen({
  message,
  onRetry,
  onSignOut,
}: {
  message: string;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  return (
    <div className={styles.bootScreen}>
      <p>{message}</p>
      <button type="button" className={styles.bootRetry} onClick={onRetry}>
        Try again
      </button>
      <button type="button" className={styles.bootSignOut} onClick={onSignOut}>
        Sign out
      </button>
    </div>
  );
}

export type SessionResult = {
  subject: string;
  subjects: string[];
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
  clientSessionId: string;
  startedAt: string;
  endedAt: string;
  trackingEnabled: boolean;
  endedBecauseSleep?: boolean;
};

export default function App() {
  const {
    user,
    updateCoins,
    setCoins,
    refreshProfile,
    applyProfile,
    authChecked,
    hasCompletedOnboarding,
    onboardingChecked,
    isCompletingSignup,
    updateSubjects,
    updateTodos,
    bootError,
    retryBoot,
    signOut,
  } = useAuth();
  useTheme();
  const [page, setPage] = useState<Page>("dashboard");
  const [sessionConfig, setSessionConfig] = useState<SessionConfig | null>(
    null,
  );
  const [sessionResult, setSessionResult] = useState<SessionResult | null>(
    null,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [sessionSaved, setSessionSaved] = useState(false);
  const [coinsBeforeSave, setCoinsBeforeSave] = useState<number | null>(null);
  const carryIncompleteRef = useRef(false);
  const introBoot = useIntroBoot({
    authChecked,
    onboardingChecked,
    bootError,
    user,
    hasCompletedOnboarding,
    isCompletingSignup,
  });
  const intro = useStartupIntro(introBoot);
  const [sessionStartPlaying, setSessionStartPlaying] = useState(false);
  const [sessionStartReduced, setSessionStartReduced] = useState(false);
  const introActive = intro.phase !== "done";
  const hideTitleLogo = introActive && introHidesTitleLogo(intro);
  const showAppChrome = !introActive || intro.phase === "docking" || intro.phase === "revealing";

  useEffect(() => {
    if (!user) setPage("dashboard");
  }, [user]);

  const nav = (p: Page) => setPage(p);
  const beginSession = (config: SessionConfig) => {
    if (sessionStartPlaying || sessionConfig) return;
    if (!armSessionStart()) return;
    setSessionStartReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    setSessionConfig(config);
    setSessionStartPlaying(true);
    setPage("session");
  };
  const endSessionStart = useCallback(() => {
    finishSessionStart();
    setSessionStartPlaying(false);
  }, []);
  const showBottomNav =
    Boolean(user) &&
    hasCompletedOnboarding &&
    !isCompletingSignup &&
    (page === "dashboard" || page === "history" || page === "leaderboard" || page === "settings");

  const persistSession = async (result: SessionResult, previousCoins: number) => {
    setSavingSession(true);
    setSaveError(null);
    const saved = await window.electronAPI.saveSession({
      subject: result.subject,
      subjects: result.subjects,
      durationMinutes: result.durationMinutes,
      focusScore: result.focusScore,
      pointsEarned: result.pointsEarned,
      todosCompleted: result.todosCompleted,
      todos: result.todos,
      clientSessionId: result.clientSessionId,
      startedAt: result.startedAt,
      endedAt: result.endedAt,
      trackingEnabled: result.trackingEnabled,
      noData: result.noData,
    });
    setSavingSession(false);
    if (!saved.ok) {
      setCoins(previousCoins);
      setSessionSaved(false);
      setSaveError(saved.error ?? "Could not save this session. Check your connection and try again.");
      return;
    }
    if (saved.profile) applyProfile(saved.profile);
    else await refreshProfile();
    const nextTodos = carryIncompleteRef.current
      ? resetTodosForNextSession(result.todos.filter((todo) => !todo.done))
      : resetTodosForNextSession(result.todos);
    const todosSaved = await updateTodos(nextTodos);
    if (!todosSaved) {
      setSessionSaved(false);
      setSaveError("Session saved, but tasks could not be updated. Try again.");
      return;
    }
    setSessionSaved(true);
  };

  const handleSessionEnd = async (result: SessionResult) => {
    setSessionResult(result);
    setPage("sessionend");
    setSaveError(null);
    setSessionSaved(false);
    carryIncompleteRef.current = false;

    const previousCoins = user?.coins ?? 0;
    setCoinsBeforeSave(previousCoins);
    if (!result.noData) await updateCoins(result.pointsEarned);
    await persistSession(result, previousCoins);
  };

  const retrySave = async () => {
    if (!sessionResult || savingSession) return;
    if (coinsBeforeSave == null) return;
    if (!sessionResult.noData) setCoins(coinsBeforeSave + sessionResult.pointsEarned);
    await persistSession(sessionResult, coinsBeforeSave);
  };

  const handleCarryChange = async (nextCarry: boolean) => {
    if (!sessionResult) return;
    carryIncompleteRef.current = nextCarry;
    const next = nextCarry
      ? resetTodosForNextSession(sessionResult.todos.filter((todo) => !todo.done))
      : resetTodosForNextSession(sessionResult.todos);
    const todosSaved = await updateTodos(next);
    if (!todosSaved) {
      setSaveError("Could not save tasks. Check your connection and try again.");
      return;
    }
    if (saveError === "Could not save tasks. Check your connection and try again.") setSaveError(null);
  };

  if ((!authChecked || !onboardingChecked) && !introActive) {
    return (
      <div className={styles.appShell}>
        <div className={styles.titlebar}>
          <img src="./logo512dark.svg" alt="Flowstate" />
        </div>
        <div className={styles.bootScreen}>Loading Flowstate…</div>
      </div>
    );
  }

  if (bootError && !introActive) {
    return (
      <div className={styles.appShell}>
        <div className={styles.titlebar}>
          <img src="./logo512dark.svg" alt="Flowstate" />
        </div>
        <BootErrorScreen
          message={bootError}
          onRetry={() => void retryBoot()}
          onSignOut={() => void signOut()}
        />
      </div>
    );
  }

  if (introActive && (!authChecked || !onboardingChecked || bootError)) {
    return (
      <div className={styles.appShell}>
        <div className={styles.titlebar}>
          <img
            src="./logo512dark.svg"
            alt="Flowstate"
            data-titlebar-logo=""
            className={hideTitleLogo ? styles.titlebarLogoHidden : undefined}
          />
        </div>
        <StartupIntro snapshot={intro} />
      </div>
    );
  }

  let content: React.ReactNode;

  if (!hasCompletedOnboarding || isCompletingSignup) {
    content = <Onboarding />;
  } else if (!user) {
    content = <Onboarding startAt="auth" />;
  } else if (page === "dashboard") {
    content = <Dashboard nav={nav} user={user} streak={user.streak} />;
  } else if (page === "presession" || page === "session") {
    const showForm = page === "presession" || !sessionConfig || sessionStartPlaying;
    content = (
      <>
        {page === "session" && sessionConfig ? (
          <ActiveSession
            key="active-session"
            nav={nav}
            config={sessionConfig}
            onEnd={handleSessionEnd}
          />
        ) : null}
        {showForm && user ? (
          <PreSession
            key="pre-session"
            nav={nav}
            onStart={beginSession}
            subjects={user.subjects}
            setSubjects={updateSubjects}
            initialTodos={user.todos}
            onTodosChange={updateTodos}
            exiting={sessionStartPlaying}
          />
        ) : null}
        {sessionStartPlaying ? (
          <SessionStartTransition reduced={sessionStartReduced} onDone={endSessionStart} />
        ) : null}
      </>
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
        trackingEnabled={sessionResult?.trackingEnabled ?? true}
        endedBecauseSleep={sessionResult?.endedBecauseSleep === true}
        streak={user.streak}
        saveError={saveError}
        saving={savingSession}
        saved={sessionSaved}
        onRetrySave={() => void retrySave()}
        onCarryChange={(carry) => void handleCarryChange(carry)}
      />
    );
  } else if (page === "history") {
    content = <History user={user} streak={user.streak} />;
  } else if (page === "leaderboard") {
    content = <Leaderboard user={user} streak={user.streak} />;
  } else if (page === "settings") {
    content = (
      <Settings
        nav={nav}
        user={user}
        subjects={user.subjects}
        setSubjects={updateSubjects}
      />
    );
  } else {
    content = <Dashboard nav={nav} user={user} streak={user.streak} />;
  }

  return (
    <div className={styles.appShell}>
      <div className={styles.titlebar}>
        <img
          src="./logo512dark.svg"
          alt="Flowstate"
          data-titlebar-logo=""
          className={hideTitleLogo ? styles.titlebarLogoHidden : undefined}
        />
      </div>
      {introActive ? <StartupIntro snapshot={intro} /> : null}
      {showAppChrome ? <ModelStatusBanner /> : null}
      {showAppChrome ? (
        <div className={`${styles.pageContent} ${intro.phase === "docking" || intro.phase === "revealing" ? styles.pageReveal : ""}`}>{content}</div>
      ) : null}
      {showAppChrome && showBottomNav ? <NavBarBottom nav={nav} current={page} /> : null}
    </div>
  );
}