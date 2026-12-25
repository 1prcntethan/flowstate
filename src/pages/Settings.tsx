import { useEffect, useRef, useState } from "react";
import type { Page } from "../App";
import type { User } from "../types";
import { ALLOWED_MAX, addAllowedApp, allowedIssueMessage, normalizeAllowedApps } from "../allowedApps";
import { LIST_MAX, addSubject, listIssueMessage } from "../todos";
import styles from "./Settings.module.css";
import { useAuth } from "../auth/AuthContext";
import Avatar from "../components/Avatar";
import AvatarCropModal from "../components/AvatarCropModal";
import Skeleton from "../components/Skeleton";
import UsernameClaim from "../components/UsernameClaim";

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type Props = {
  nav: (p: Page) => void;
  user: User;
  subjects: string[];
  setSubjects: (update: React.SetStateAction<string[]>) => Promise<boolean> | void;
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
  const { signOut, refreshProfile, applyAvatarUrl, applyProfile } = useAuth();
  const photoInputRef = useRef<HTMLInputElement | null>(null);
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

  const [subjectInput, setSubjectInput] = useState("");
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [allowedApps, setAllowedApps] = useState<string[]>([]);
  const [allowedLoaded, setAllowedLoaded] = useState(false);
  const [allowedInput, setAllowedInput] = useState("");
  const [allowedError, setAllowedError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<"history" | "account" | null>(null);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);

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
    const previous = allowedApps;
    const cleaned = normalizeAllowedApps(apps);
    setAllowedApps(cleaned);
    void window.electronAPI.setAllowedApps(cleaned).catch(() => {
      setAllowedApps(previous);
      setAllowedError("Could not save allowed apps. Try again.");
    });
  };

  const runDanger = async () => {
    if (!confirmAction) return;
    setDangerBusy(true);
    setDangerError(null);
    try {
      if (confirmAction === "history") {
        const result = await window.electronAPI.deleteSessionHistory();
        if (!result.ok) throw new Error(result.error ?? "Could not delete session history.");
        if (result.profile) applyProfile(result.profile);
        else await refreshProfile();
        setConfirmAction(null);
        return;
      }
      const result = await window.electronAPI.deleteAccount();
      if (!result.ok) throw new Error(result.error ?? "Could not delete this account.");
      await signOut();
    } catch (error) {
      setDangerError(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      setDangerBusy(false);
    }
  };

  const persistSubjects = async (update: React.SetStateAction<string[]>) => {
    const saved = await setSubjects(update);
    if (saved === false) {
      setSubjectError("Could not save subjects. Check your connection and try again.");
      return;
    }
    setSubjectError(null);
  };

  const removeSubject = (s: string) => {
    void persistSubjects((prev) => prev.filter((x) => x !== s));
  };

  const removeApp = (app: string) => persistAllowed(allowedApps.filter((item) => item !== app));

  const handleAddAllowed = () => {
    const result = addAllowedApp(allowedApps, allowedInput);
    if (!result.ok) {
      setAllowedError(allowedIssueMessage(result.reason));
      return;
    }
    persistAllowed(result.apps);
    setAllowedInput("");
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
      setSubjectError(listIssueMessage(result.reason, "subject"));
      return;
    }
    void persistSubjects(result.subjects);
    setSubjectInput("");
    setSubjectError(null);
  };

  const onPickPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!PHOTO_TYPES.has(file.type)) {
      setAvatarError("Choose a JPG, PNG, WebP, or GIF photo.");
      return;
    }
    setAvatarError(null);
    setCropFile(file);
  };

  const saveCroppedAvatar = async (bytes: ArrayBuffer) => {
    setAvatarBusy(true);
    setAvatarError(null);
    const result = await window.electronAPI.saveAvatar(bytes);
    setAvatarBusy(false);
    if (!result.ok) {
      throw new Error(result.error ?? "Could not save the photo.");
    }
    const nextUrl =
      typeof result.profile?.avatarUrl === "string" && result.profile.avatarUrl.startsWith("https://")
        ? result.profile.avatarUrl
        : null;
    applyAvatarUrl(nextUrl);
    setCropFile(null);
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    setAvatarError(null);
    const result = await window.electronAPI.deleteAvatar();
    setAvatarBusy(false);
    if (!result.ok) {
      setAvatarError(result.error ?? "Could not remove the photo.");
      return;
    }
    applyAvatarUrl(null);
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
        <section id="section-Profile" className={`${styles.section} ${styles.card}`}>
          <div className={styles.cardHead}>
            <span className={styles.sectionTitle}>Profile</span>
          </div>
          <div className={styles.profileRow}>
            <Avatar name={user.username ?? user.name} src={user.avatarUrl} size={72} />
            <div className={styles.profileInfo}>
              <div className={styles.profileIdentity}>
                <span className={styles.username}>{user.username ? `@${user.username}` : user.name}</span>
                <span className={styles.email}>{user.id}</span>
              </div>
              <div className={styles.photoActions}>
                <button
                  type="button"
                  className={styles.photoBtn}
                  onClick={() => photoInputRef.current?.click()}
                  disabled={avatarBusy}
                >
                  Change photo
                </button>
                {user.avatarUrl && (
                  <button type="button" className={styles.removePhotoBtn} onClick={() => void removeAvatar()} disabled={avatarBusy}>
                    Remove photo
                  </button>
                )}
              </div>
              <input
                ref={photoInputRef}
                className={styles.hiddenFile}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(event) => {
                  onPickPhoto(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              {avatarError && <p className={styles.inlineError}>{avatarError}</p>}
              <UsernameClaim
                currentUsername={user.username}
                compact
                hideHandle
                allowChange={Boolean(user.username)}
                usernameChangedAt={user.usernameChangedAt}
                onClaimed={async () => {
                  await refreshProfile();
                }}
              />
            </div>
            <button className={styles.signOutBtn} onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </section>

        <section id="section-Subjects" className={`${styles.section} ${styles.card}`}>
          <div className={styles.cardHead}>
            <span className={styles.sectionTitle}>Study subjects</span>
            <span className={styles.count}>{subjects.length} / {LIST_MAX}</span>
          </div>
          <p className={styles.helperText}>These names tag your sessions. You can keep up to 10.</p>
          <div className={styles.chips}>
            {subjects.length === 0 ? (
              <p className={styles.emptyState}>No subjects yet. Add one below.</p>
            ) : (
              subjects.map((subject) => (
                <span key={subject} className={styles.chip}>
                  <span className={styles.chipLabel}>{subject}</span>
                  <button
                    type="button"
                    className={styles.chipX}
                    onClick={() => removeSubject(subject)}
                    aria-label={`Remove ${subject}`}
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </div>
          <div className={styles.addRow}>
            <input
              type="text"
              placeholder="Subject name"
              value={subjectInput}
              onChange={(event) => {
                setSubjectInput(event.target.value);
                if (subjectError) setSubjectError(null);
              }}
              onKeyDown={(event) => event.key === "Enter" && handleAddSubject()}
              maxLength={100}
              aria-label="Subject name"
            />
            <button type="button" className={styles.addBtn} onClick={handleAddSubject}>
              Add
            </button>
          </div>
          {subjectError && <p className={styles.inlineError}>{subjectError}</p>}
        </section>

        <section id="section-Allowed" className={`${styles.section} ${styles.card}`}>
          <div className={styles.cardHead}>
            <span className={styles.sectionTitle}>Allowed apps and sites</span>
            <span className={styles.count}>{allowedLoaded ? `${allowedApps.length} / ${ALLOWED_MAX}` : "…"}</span>
          </div>
          <p className={styles.helperText}>
            You can edit this list anytime, including during a session. These apps count less toward off task when they sit beside your work. A screen that is only that app is still off task. The list stays on this computer and applies on the next check.
          </p>
          <div className={styles.chips}>
            {!allowedLoaded ? (
              <>
                <Skeleton height={36} width={96} radius={20} />
                <Skeleton height={36} width={112} radius={20} />
                <Skeleton height={36} width={88} radius={20} />
              </>
            ) : allowedApps.length === 0 ? (
              <p className={styles.emptyState}>No allowed apps or sites yet. Add one below.</p>
            ) : (
              allowedApps.map((app) => (
                <span key={app} className={styles.chip}>
                  <span className={styles.chipLabel}>{app}</span>
                  <button
                    type="button"
                    className={styles.chipX}
                    onClick={() => removeApp(app)}
                    aria-label={`Remove ${app}`}
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </div>
          <div className={styles.addRow}>
            <input
              type="text"
              placeholder="App name or site, such as Discord or notion.so"
              value={allowedInput}
              onChange={(event) => {
                setAllowedInput(event.target.value);
                if (allowedError) setAllowedError(null);
              }}
              onKeyDown={(event) => event.key === "Enter" && handleAddAllowed()}
              maxLength={60}
              aria-label="App name or site"
              disabled={!allowedLoaded}
            />
            <button type="button" className={styles.addBtn} onClick={handleAddAllowed} disabled={!allowedLoaded}>
              Add
            </button>
          </div>
          {allowedError && <p className={styles.inlineError}>{allowedError}</p>}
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
          <button
            className={styles.textLink}
            type="button"
            onClick={() => void window.electronAPI.openExternal("https://getflowstate.org/privacy")}
          >
            Privacy policy
          </button>

          {/* <button className={styles.actionRow}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            Export session data to CSV
          </button> */}

          <button
            type="button"
            className={`${styles.actionRow} ${styles.actionAmber}`}
            onClick={() => {
              setDangerError(null);
              setConfirmAction("history");
            }}
          >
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

          <button
            type="button"
            className={`${styles.actionRow} ${styles.actionRed}`}
            onClick={() => {
              setDangerError(null);
              setConfirmAction("account");
            }}
          >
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

      {cropFile && (
        <AvatarCropModal
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onSave={saveCroppedAvatar}
        />
      )}

      {confirmAction && (
        <div className={styles.modalOverlay} onClick={() => !dangerBusy && setConfirmAction(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h2 className={styles.modalTitle}>
              {confirmAction === "history" ? "Delete session history?" : "Delete this account?"}
            </h2>
            <p className={styles.modalText}>
              {confirmAction === "history"
                ? "This removes saved sessions, coins, streaks, and study totals. Your username, subjects, todos, friends, and squads stay."
                : "This permanently deletes your Flowstate account, sessions, friends, squads, and profile photo."}
            </p>
            {dangerError && <p className={styles.inlineError}>{dangerError}</p>}
            <div className={styles.confirmActions}>
              <button type="button" className={styles.photoBtn} onClick={() => setConfirmAction(null)} disabled={dangerBusy}>
                Cancel
              </button>
              <button type="button" className={styles.dangerBtn} onClick={() => void runDanger()} disabled={dangerBusy}>
                {dangerBusy ? "Working…" : confirmAction === "history" ? "Delete history" : "Delete account"}
              </button>
            </div>
          </div>
        </div>
      )}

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
                <strong>Focus numbers</strong> — session duration, curved focus
                score, coins, streak, and subject tags. Per-check labels, URLs,
                and app names are not stored.
              </p>
              <p className={styles.modalText}>
                <strong>Todos</strong> — the task text you type (up to 10),
                whether each task is done, and how many were completed. This is
                text you entered, not text from your screen. Todos sync with
                your account so they can carry into the next session.
              </p>
              <p className={styles.modalText}>
                <strong>Profile photo</strong> — if you choose one, FlowState
                stores a 256×256 WebP you cropped. Screenshots, OCR text, and
                focused app names are never used as a photo.
              </p>
            </section>

            <section className={styles.modalSection}>
              <h3 className={styles.modalSectionHead}>
                What this means for you
              </h3>
              <p className={styles.modalText}>
                Screenshots and text read from your screen never leave your
                computer and are not kept after each check. Todo text you type
                is saved to your account so the next session can start with the
                same list.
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
