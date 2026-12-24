import { useEffect, useState } from "react";
import styles from "./Permissions.module.css";

type AccessStatus = "granted" | "denied" | "not-determined" | "restricted" | "unknown";

type Props = { onNext: () => void };

const MAC_STEPS = [
  'Click "Open System Settings" below',
  "Open Privacy & Security, then Screen Recording",
  "Turn on Flowstate",
  "If a session still reads a blank screen, Screen Recording is still off",
];

const WINDOWS_STEPS = [
  'Click "Open privacy settings" below',
  "Confirm Flowstate can capture the screen if Windows asks",
  "Come back here and tap I've enabled it",
  "If a session still reads a blank screen, screen capture is still blocked",
];

export default function Permissions({ onNext }: Props) {
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<AccessStatus>("not-determined");
  const [platform, setPlatform] = useState<string>("darwin");
  const [showNotGranted, setShowNotGranted] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const nextPlatform = await window.electronAPI.getPlatform();
        if (live) setPlatform(nextPlatform);
        const nextStatus = await window.electronAPI.checkScreenAccess();
        if (!live) return;
        setStatus(nextStatus);
        if (nextStatus === "granted") onNext();
      } catch {
        if (live) setStatus("unknown");
      } finally {
        if (live) setChecking(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [onNext]);

  const handleOpenSettings = () => {
    void window.electronAPI.openScreenSettings();
  };

  const handleCheckAgain = async () => {
    try {
      const next = await window.electronAPI.checkScreenAccess();
      setStatus(next);
      if (next === "granted") {
        onNext();
        return;
      }
    } catch {
      setStatus("unknown");
    }
    setShowNotGranted(true);
  };

  if (checking) {
    return (
      <div className="page">
        <div className={styles.container}>
          <h1 className={styles.title}>Checking screen access</h1>
          <p className={styles.subtitle}>This only takes a moment.</p>
        </div>
      </div>
    );
  }

  const windows = platform === "win32";
  const steps = windows ? WINDOWS_STEPS : MAC_STEPS;

  return (
    <div className="page">
      <div className={styles.container}>
        <div className={styles.iconBox} />
        <h1 className={styles.title}>Enable screen access</h1>
        <p className={styles.subtitle}>
          Flowstate reads your screen locally to score your focus. Nothing is
          uploaded or saved as an image.
        </p>

        <div className={styles.stepsCard}>
          {steps.map((step, index) => (
            <div className={styles.stepRow} key={step}>
              <span className={styles.stepNum}>{index + 1}</span>
              <span className={styles.stepText}>{step}</span>
            </div>
          ))}
        </div>

        <div className={styles.previewCard}>
          <span className={styles.previewLabel}>{windows ? "Windows privacy preview" : "System Settings preview"}</span>
          <div className={styles.previewRow}>
            <div className={styles.previewIcon} />
            <span className={styles.previewName}>Flowstate</span>
            <span className={styles.previewToggle} />
          </div>
        </div>

        {showNotGranted && (
          <p className={styles.notGranted}>
            Permission not detected yet. A blank capture means screen access is still off. Enable Flowstate, then try again.
          </p>
        )}

        <div className={styles.actions}>
          <button className={styles.primaryBtn} onClick={handleOpenSettings}>
            {windows ? "Open privacy settings →" : "Open System Settings →"}
          </button>
          <button className={styles.secondaryBtn} onClick={() => void handleCheckAgain()}>
            I've enabled it →
          </button>
        </div>
        {status === "restricted" && (
          <p className={styles.notGranted}>This computer is blocking screen recording for Flowstate.</p>
        )}
      </div>
    </div>
  );
}
