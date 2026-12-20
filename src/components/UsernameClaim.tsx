import { useState } from "react";
import {
  USERNAME_HELP,
  usernameClaimError,
  validateUsername,
} from "../leaderboard";
import styles from "./UsernameClaim.module.css";

type Props = {
  currentUsername: string | null;
  onClaimed: (username: string) => Promise<void> | void;
  compact?: boolean;
};

export default function UsernameClaim({ currentUsername, onClaimed, compact = false }: Props) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (currentUsername) {
    return (
      <div className={compact ? styles.compactClaimed : styles.claimed}>
        <span className={styles.handle}>@{currentUsername}</span>
        <span className={styles.helper}>This is the public name shown on leaderboards.</span>
      </div>
    );
  }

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
      await onClaimed(checked.username);
    } catch (error) {
      setError(usernameClaimError(error instanceof Error ? error.message : String(error)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={compact ? styles.compact : styles.card}>
      <div className={styles.copy}>
        <strong className={styles.title}>Claim your public @username</strong>
        <span className={styles.helper}>{USERNAME_HELP}</span>
      </div>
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
          {saving ? "Claiming…" : "Claim"}
        </button>
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
