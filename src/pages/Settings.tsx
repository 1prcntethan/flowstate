import { useEffect, useState } from "react";
import type { Page } from "../App";
import type { User } from "../types";
import { addAllowedApp, allowedIssueMessage, normalizeAllowedApps } from "../allowedApps";
import { addSubject, listIssueMessage } from "../todos";
import styles from "./Settings.module.css";
import { useAuth } from "../auth/AuthContext";
import Skeleton from "../components/Skeleton";
import UsernameClaim from "../components/UsernameClaim";

type Props = {
  nav: (p: Page) => void;
  user: User;
  subjects: string[];
  setSubjects: React.Dispatch<React.SetStateAction<string[]>>;
};

type BreakStyle = "pomodoro" | "manual";
type ThemeMode = "light" | "dark" | "system";

const NAV_SECTIONS = [
  "Profile",
  "Subjects",
  // "Tracking",
  // "Notifications",
  // "App",
  "Data & Privacy",
] as const;

const DEFAULT_APPS = ["Spotify", "Apple Music", "Finder"];

export default function Settings({ nav, user, subjects, setSubjects }: Props) {
  const { signOut, refreshProfile } = useAuth();
  const [activeSection, setActiveSection] = useState<string>("Profile");
  const [showCollectModal, setShowCollectModal] = useState(false);

  const [studyApps, setStudyApps] = useState<string[]>(DEFAULT_APPS);
  const [breakStyle, setBreakStyle] = useState<BreakStyle>("pomodoro");

  const [notifLeaderboard, setNotifLeaderboard] = useState(true);
  const [notifFriendRequests, setNotifFriendRequests] = useState(true);
  const [notifStreak, setNotifStreak] = useState(true);
  const [notifRemind, setNotifRemind] = useState(false);

  const [launchAtLogin, setLaunchAtLogin] = useState(true);
  const [defaultMinimode, setDefaultMinimode] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");

  const [showSubjectInput, setShowSubjectInput] = useState(false);
  const [subjectInput, setSubjectInput] = useState("");
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [allowedApps, setAllowedApps] = useState<string[]>([]);
  const [allowedLoaded, setAllowedLoaded] = useState(false);
  const [showAllowedInput, setShowAllowedInput] = useState(false);
  const [allowedInput, setAllowedInput] = useState("");
  const [allowedError, setAllowedError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    window.electronAPI
      .getAllowedApps()
      .then((apps) => {
        if (live) setAllowedApps(normalizeAllowedApps(apps));
      })
      .catch(() => {
        if (live) setAllowedApps([]);
      })
      .finally(() => {
        if (live) setAllowedLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const persistAllowed = (apps: string[]) => {
    const cleaned = normalizeAllowedApps(apps);
    setAllowedApps(cleaned);
    void window.electronAPI.setAllowedApps(cleaned);
  };

  const removeSubject = (s: string) =>
    setSubjects((prev) => prev.filter((x) => x !== s));

  const removeApp = (app: string) => persistAllowed(allowedApps.filter((item) => item !== app));

  const handleAddAllowed = () => {
    const result = addAllowedApp(allowedApps, allowedInput);
    if (!result.ok) {
      setAllowedError(allowedIssueMessage(result.reason));
      return;
    }
    persistAllowed(result.apps);
    setAllowedInput("");
    setShowAllowedInput(false);
    setAllowedError(null);
  };

  const scrollTo = (id: string) => {
    setActiveSection(id);
    document
      .getElementById(`section-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleAddSubject = () => {
    const result = addSubject(subjects, subjectInput);
    if (!result.ok) {
      if (result.reason !== "duplicate") {
        setSubjectError(listIssueMessage(result.reason, "subject"));
      }
      return;
    }
    setSubjects(result.subjects);
    setSubjectInput("");
    setShowSubjectInput(false);
    setSubjectError(null);
  };

  return (
    <div className={`page ${styles.settingsPage}`}>
      {/* ── Left sidebar ── */}
      {/* <div className={styles.sidebar}>
        <button className={styles.backBtn} onClick={() => nav("dashboard")}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          Dashboard
        </button>
        <nav className={styles.sideNav}>
          {NAV_SECTIONS.map((s) => (
            <button
              key={s}
              className={styles.navItem}
              onClick={() => scrollTo(s)}
            >
              <span
                className={`${styles.navDot} ${activeSection === s ? styles.navDotActive : ""}`}
              />
              {s}
            </button>
          ))}
        </nav>
        <button className={styles.signOutBtn} onClick={() => nav("dashboard")}>
          Sign out
        </button>
      </div> */}
      <div className={styles.headerSection}>
        <button className={styles.backButton} onClick={() => nav("dashboard")}>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Dashboard</span>
        </button>
        <span className={styles.title}>Settings</span>
      </div>
      {/* ── Right content ── */}
      <div className={styles.content}>
        {/* PROFILE */}
        <section id="section-Profile" className={styles.section}>
          <span className={styles.sectionTitle}>PROFILE</span>
          <div className={styles.profileRow}>
            <button className={styles.avatarBtn}>
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4Z" />
              </svg>
            </button>
            <div className={styles.profileInfo}>
              <span className={styles.username}>{user.username ? `@${user.username}` : user.name}</span>
              <span className={styles.email}>{user.id}</span>
              {!user.username && (
                <UsernameClaim
                  currentUsername={null}
                  compact
                  onClaimed={async () => {
                    await refreshProfile();
                  }}
                />
              )}
            </div>
            <button className={styles.signOutBtn} onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </section>

        {/* STUDY SUBJECTS */}
        <section id="section-Subjects" className={styles.section}>
          <span className={styles.sectionTitle}>STUDY SUBJECTS</span>
          <div className={styles.chips}>
            {subjects.map((s) => (
              <button
                key={s}
                className={styles.chip}
                onClick={() => removeSubject(s)}
                title="Click to remove"
              >
                <span className={styles.chipLabel}>{s}</span>
                <span className={styles.chipX}>×</span>
              </button>
            ))}
            <button
              className={styles.chipAdd}
              onClick={() => setShowSubjectInput((v) => !v)}
            >
              + Add
            </button>
          </div>
          {showSubjectInput && (
            <div className={styles.subjectInput}>
              <input
                autoFocus
                type="text"
                placeholder="Subject name..."
                value={subjectInput}
                onChange={(e) => setSubjectInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddSubject()}
                maxLength={100}
              />
              <button onClick={handleAddSubject}>Add</button>
            </div>
          )}
          {subjectError && <p className={styles.modalText}>{subjectError}</p>}
        </section>

        <section id="section-Allowed" className={styles.section}>
          <span className={styles.sectionTitle}>ALLOWED APPS AND SITES</span>
          <div className={styles.chips}>
            {!allowedLoaded ? (
              <>
                <Skeleton height={36} width={96} radius={20} />
                <Skeleton height={36} width={112} radius={20} />
                <Skeleton height={36} width={88} radius={20} />
              </>
            ) : (
              <>
                {allowedApps.map((app) => (
                  <button
                    key={app}
                    className={styles.chip}
                    onClick={() => removeApp(app)}
                    title="Click to remove"
                  >
                    <span className={styles.chipLabel}>{app}</span>
                    <span className={styles.chipX}>×</span>
                  </button>
                ))}
                <button
                  className={styles.chipAdd}
                  onClick={() => setShowAllowedInput((open) => !open)}
                >
                  + Add
                </button>
              </>
            )}
          </div>
          {showAllowedInput && (
            <div className={styles.subjectInput}>
              <input
                autoFocus
                type="text"
                placeholder="App name or site, such as Discord or notion.so"
                value={allowedInput}
                onChange={(event) => setAllowedInput(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && handleAddAllowed()}
                maxLength={60}
              />
              <button onClick={handleAddAllowed}>Add</button>
            </div>
          )}
          {allowedError && <p className={styles.modalText}>{allowedError}</p>}
          <span className={styles.helperText}>
            These apps count less toward off task when they sit beside your work. A screen that is only that app is still off task. The list stays on this computer and applies on the next check.
          </span>
        </section>

        {/* TRACKING
        <section id="section-Tracking" className={styles.section}>
          <span className={styles.sectionTitle}>TRACKING</span>

          <div className={styles.row}>
            <span className={styles.rowLabel}>Default break style</span>
            <div className={styles.segmented}>
              <button
                className={`${styles.segment} ${breakStyle === "pomodoro" ? styles.segmentActive : ""}`}
                onClick={() => setBreakStyle("pomodoro")}
              >
                Pomodoro
              </button>
              <button
                className={`${styles.segment} ${breakStyle === "manual" ? styles.segmentActive : ""}`}
                onClick={() => setBreakStyle("manual")}
              >
                Manual
              </button>
            </div>
          </div>

          <div className={styles.subRow}>
            <span className={styles.rowLabel}>Study buddy apps</span>
          </div>
          <div className={styles.chips}>
            {studyApps.map((a) => (
              <button
                key={a}
                className={styles.chip}
                onClick={() => removeApp(a)}
              >
                {a}
              </button>
            ))}
            <button className={styles.chipAdd}>+ Add App</button>
          </div>
          <span className={styles.helperText}>
            These apps are never counted as off task
          </span>
        </section> */}

        {/* NOTIFICATIONS
        <section id="section-Notifications" className={styles.section}>
          <span className={styles.sectionTitle}>NOTIFICATIONS</span>

          <div className={styles.row}>
            <span className={styles.rowLabel}>Leaderboard rank changes</span>
            <ToggleSwitch
              checked={notifLeaderboard}
              onChange={setNotifLeaderboard}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Friend requests</span>
            <ToggleSwitch
              checked={notifFriendRequests}
              onChange={setNotifFriendRequests}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Streak reminders</span>
            <ToggleSwitch checked={notifStreak} onChange={setNotifStreak} />
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Remind me at</span>
            <ToggleSwitch checked={notifRemind} onChange={setNotifRemind} />
          </div>
        </section> */}

        {/* APP
        <section id="section-App" className={styles.section}>
          <span className={styles.sectionTitle}>APP</span>

          <div className={styles.row}>
            <span className={styles.rowLabel}>Launch at login</span>
            <ToggleSwitch checked={launchAtLogin} onChange={setLaunchAtLogin} />
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Default minimode</span>
            <ToggleSwitch
              checked={defaultMinimode}
              onChange={setDefaultMinimode}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Theme</span>
            <div className={styles.segmented}>
              <button
                className={`${styles.segment} ${themeMode === "light" ? styles.segmentActive : ""}`}
                onClick={() => setThemeMode("light")}
              >
                Light
              </button>
              <button
                className={`${styles.segment} ${themeMode === "dark" ? styles.segmentActive : ""}`}
                onClick={() => setThemeMode("dark")}
              >
                Dark
              </button>
              <button
                className={`${styles.segment} ${themeMode === "system" ? styles.segmentActive : ""}`}
                onClick={() => setThemeMode("system")}
              >
                System
              </button>
            </div>
          </div>
        </section> */}

        {/* DATA & PRIVACY */}
        <section id="section-History" className={styles.section}>
          <span className={styles.sectionTitle}>DATA &amp; PRIVACY</span>

          <button
            className={styles.textLink}
            onClick={() => setShowCollectModal(true)}
          >
            What we collect
          </button>

          {/* <button className={styles.actionRow}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            Export session data to CSV
          </button> */}

          <button className={`${styles.actionRow} ${styles.actionAmber}`}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            Delete session history
          </button>

          <button className={`${styles.actionRow} ${styles.actionRed}`}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            Delete Account
          </button>
        </section>

        <div style={{ height: 40 }} />
      </div>

      {/* ── What We Collect modal ── */}
      {showCollectModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => setShowCollectModal(false)}
        >
          <div
            className={styles.modalCard}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className={styles.modalClose}
              onClick={() => setShowCollectModal(false)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>

            <h2 className={styles.modalTitle}>What we collect</h2>

            <section className={styles.modalSection}>
              <h3 className={styles.modalSectionHead}>
                Stored locally on your computer
              </h3>
              <p className={styles.modalText}>
                <strong>Screenshots and screen text</strong> — a screenshot is
                held only long enough to read text for a focus check, then
                discarded. It is never saved on your device, never logged, and
                never uploaded. Text read from the screen is not stored either.
              </p>
            </section>

            <section className={styles.modalSection}>
              <h3 className={styles.modalSectionHead}>
                Stored in our database
              </h3>
              <p className={styles.modalText}>
                <strong>Focus numbers</strong> — focus time, focus percentage,
                and whether each recorded check was on-task, off-task, or
                ambiguous. No URLs and no app names.
              </p>
              <p className={styles.modalText}>
                <strong>Todos</strong> — the task text you type for a session
                (up to 10), whether each task is done, and how many were
                completed. This is text you entered, not text from your screen.
              </p>
            </section>

            <section className={styles.modalSection}>
              <h3 className={styles.modalSectionHead}>
                What this means for you
              </h3>
              <p className={styles.modalText}>
                Screenshots and text read from your screen never leave your
                computer and are not kept after each check. Todo text you type
                is saved with the session so you can see what you planned.
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={styles.toggle}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={styles.slider} />
    </label>
  );
}
