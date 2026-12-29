import type { CheckLabel } from "./scoring";

type ClassifyResult = {
  label: CheckLabel;
  confidence: number;
  reason: string;
  source: "embedding" | "fallback" | "head";
  fallbackStage: null;
  stage: "embedding" | "head" | "cache" | "degraded";
  ocrBlocks: number | null;
  ocrWords: number | null;
  captureBlank: boolean;
};

function labelAt(elapsedMs: number): CheckLabel {
  if (elapsedMs < 6000) return "on_task";
  if (elapsedMs < 10000) return "off_task";
  return "on_task";
}

export function installShowcaseElectronApi() {
  const started = Date.now();
  const noop = async () => undefined;
  const api = {
    startSession: async () => ({ ok: true as const, expansion: "off" as const }),
    endSession: async () => ({ ok: true as const }),
    classify: async (): Promise<ClassifyResult> => {
      const label = labelAt(Date.now() - started);
      return {
        label,
        confidence: label === "ambiguous" ? 0.5 : 0.92,
        reason: label === "off_task" ? "off task" : "on task",
        source: "embedding",
        fallbackStage: null,
        stage: "embedding",
        ocrBlocks: 4,
        ocrWords: 40,
        captureBlank: false,
      };
    },
    getSidecarStatus: async () => ({
      state: "ready" as const,
      error: null,
      port: null,
      embedder: "ready" as const,
    }),
    retrySidecar: async () => ({
      state: "ready" as const,
      error: null,
      port: null,
      embedder: "ready" as const,
    }),
    onSidecarStatus: () => () => undefined,
    setMiniMode: noop,
    setExpandMode: noop,
    getIdleTime: async () => 0,
    getAllowedApps: async () => [],
    getFocusWaveHidden: async () => false,
    setFocusWaveHidden: async (hidden: boolean) => hidden,
    hideFocusWaveIndicator: async () => true,
    setFocusWaveSession: noop,
    setFocusWaveMood: async (mood: string) => mood,
    onFocusWaveState: () => () => undefined,
    onFocusWaveHidden: () => () => undefined,
  };
  (window as unknown as { electronAPI: typeof api }).electronAPI = api;
}
