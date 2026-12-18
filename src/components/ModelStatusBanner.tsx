import { useEffect, useState } from "react";
import { reducedAccuracyCopy, type EmbedderState } from "../checkerStatus";
import styles from "./ModelStatusBanner.module.css";

type SidecarStatus = {
  state: "stopped" | "starting" | "ready" | "restarting" | "error";
  error: string | null;
  port: number | null;
  embedder: EmbedderState;
};

export default function ModelStatusBanner() {
  const [sidecar, setSidecar] = useState<SidecarStatus | null>(null);

  useEffect(() => {
    const api = window.electronAPI;
    let stopSidecar: () => void = () => undefined;
    api.getSidecarStatus().then(setSidecar).catch(() => undefined);
    stopSidecar = api.onSidecarStatus(setSidecar);
    return () => {
      stopSidecar();
    };
  }, []);

  if (sidecar?.state === "error") {
    return (
      <div className={styles.wrap}>
        <section className={`${styles.card} ${styles.error}`}>
          <div className={styles.row}>
            <div>
              <div className={styles.title}>Screen checks stopped</div>
              <div className={styles.sub}>
                {sidecar.error ?? "The capture service crashed. Screen checks cannot run."}
              </div>
            </div>
            <button className={styles.retry} onClick={() => void window.electronAPI.retrySidecar().then(setSidecar)}>
              Retry
            </button>
          </div>
        </section>
      </div>
    );
  }

  const reduced = reducedAccuracyCopy(sidecar?.embedder ?? "unknown");
  if (!reduced) return null;

  return (
    <div className={styles.wrap}>
      <section className={styles.card}>
        <div className={styles.title}>Reduced accuracy</div>
        <div className={styles.sub}>{reduced}</div>
      </section>
    </div>
  );
}
