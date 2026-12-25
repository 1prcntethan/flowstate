import { useState } from "react";
import {
  USERNAME_HELP,
  usernameClaimError,
  validateUsername,
} from "../leaderboard";
import styles from "./UsernameClaim.module.css";

const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

type Props = {
  currentUsername: string | null;
  onClaimed: (username: string) => Promise<void> | void;
  compact?: boolean;
  allowChange?: boolean;
  usernameChangedAt?: string | null;
  hideHandle?: boolean;
};

function cooldownCopy(changedAt: string | null | undefined): string | null {
  if (!changedAt) return null;
  const changed = Date.parse(changedAt);
  if (!Number.isFinite(changed)) return null;
  const available = changed + COOLDOWN_MS;
  if (available <= Date.now()) return null;
  return `You can change your username again on ${new Date(available).toLocaleDateString()}.`;
}

export default function UsernameClaim({
  currentUsername,
  onClaimed,
  compact = false,
  allowChange = false,
  usernameChangedAt = null,
  hideHandle = false,
}: Props) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const blocked = cooldownCopy(usernameChangedAt);

  const submit = async () => {
    const checked = validateUsername(value);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await window.electronAPI.claimUsername(checked.username);
      if (!result.ok) {
        setError(usernameClaimError(result.error ?? ""));
        return;
      }
      setValue("");
      setEditing(false);
      await onClaimed(checked.username);
    } catch (error) {
      setError(usernameClaimError(error instanceof Error ? error.message : String(error)));
    } finally {
      setSaving(false);
    }
  };

  if (currentUsername && !allowChange) {
    return (
      <div className={compact ? styles.compactClaimed : styles.claimed}>
        {!hideHandle && <span className={styles.handle}>@{currentUsername}</span>}
        <span className={styles.helper}>This is the public name shown on leaderboards.</span>
      </div>
    );
  }

  if (currentUsername && allowChange && !editing) {
    return (
      <div className={compact ? styles.compactClaimed : styles.claimed}>
        {!hideHandle && <span className={styles.handle}>@{currentUsername}</span>}
        <div className={styles.changeRow}>
          <button
            type="button"
            className={styles.change}
            onClick={() => setEditing(true)}
            disabled={Boolean(blocked)}
          >
            Change username
          </button>
          <span className={styles.helper}>
            {blocked ?? "Once every 2 weeks"}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={compact ? styles.compact : styles.card}>
      {!compact && (
        <div className={styles.copy}>
          <strong className={styles.title}>
            {currentUsername ? "Change your public @username" : "Claim your public @username"}
          </strong>
          <span className={styles.helper}>{USERNAME_HELP}</span>
        </div>
      )}
      {compact && <span className={styles.helper}>{USERNAME_HELP}</span>}
      <div className={styles.row}>
        <input
          className={styles.input}
          type="text"
          value={value}
          placeholder="@username"
          autoComplete="off"
          spellCheck={false}
          maxLength={21}
          aria-label="Public username"
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit();
          }}
        />
        <button type="button" className={styles.claim} onClick={() => void submit()} disabled={saving}>
          {saving ? (currentUsername ? "Saving…" : "Claiming…") : currentUsername ? "Save" : "Claim"}
        </button>
        {currentUsername && (
          <button type="button" className={styles.cancel} onClick={() => setEditing(false)} disabled={saving}>
            Cancel
          </button>
        )}
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
