import { useEffect, useState } from "react";
import FocusWave from "../components/FocusWave";
import { isWaveMood } from "../focusWaveIndicator";
import { waveMoodCaption, type WaveMood } from "../focusWave";
import styles from "./FocusIndicator.module.css";

export default function FocusIndicator() {
  const [mood, setMood] = useState<WaveMood>("calm");

  useEffect(() => {
    document.documentElement.dataset.view = "indicator";
    const api = window.electronAPI;
    if (!api?.onFocusWaveState) return;
    return api.onFocusWaveState((state) => {
      if (isWaveMood(state.mood)) setMood(state.mood);
    });
  }, []);

  const hide = () => {
    void window.electronAPI?.hideFocusWaveIndicator?.();
  };

  return (
    <div className={styles.shell}>
      <div className={styles.card}>
        <FocusWave mood={mood} variant="compact" />
        <div className={styles.meta}>
          <span className={styles.caption}>{waveMoodCaption(mood)}</span>
          <button type="button" className={styles.hide} onClick={hide} title="Hide focus wave">
            Hide
          </button>
        </div>
      </div>
    </div>
  );
}
