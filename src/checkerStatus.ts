export type CheckStage = "embedding" | "head" | "cache" | "degraded";
export type CheckLabel = "on_task" | "off_task" | "ambiguous";
export type EmbedderState = "ready" | "missing" | "checksum" | "unknown";

export function normalizeStage(stage: unknown, source: unknown): CheckStage {
  if (stage === "embedding" || stage === "head" || stage === "cache" || stage === "degraded") {
    return stage;
  }
  if (source === "head") return "head";
  if (source === "embedding") return "embedding";
  return "degraded";
}

export function captureDotKind(label: CheckLabel): "on" | "off" | "ambiguous" {
  if (label === "off_task") return "off";
  if (label === "ambiguous") return "ambiguous";
  return "on";
}

export function labelTitle(label: CheckLabel): string {
  if (label === "on_task") return "On task";
  if (label === "off_task") return "Off task";
  return "Ambiguous";
}

export function stageTitle(stage: CheckStage): string {
  if (stage === "embedding") return "Embedding";
  if (stage === "head") return "Head";
  if (stage === "cache") return "Cached";
  return "Reduced";
}

export function checkSummary(label: CheckLabel, stage: CheckStage, smoothed: boolean): string {
  if (smoothed) return `${labelTitle(label)} · Smoothed`;
  return `${labelTitle(label)} · ${stageTitle(stage)}`;
}

export function reducedAccuracyCopy(embedder: EmbedderState): string | null {
  if (embedder === "missing") {
    return "The embedding model is missing. Checks stay ambiguous until it is installed.";
  }
  if (embedder === "checksum") {
    return "The embedding model failed its hash check. Checks stay ambiguous until it is replaced.";
  }
  return null;
}

export type CheckDebug = {
  reason: string;
  source: "embedding" | "fallback" | "head";
  stage: CheckStage;
  ocrBlocks: number | null;
  ocrWords: number | null;
  captureBlank: boolean;
};

export function fallbackAccuracyCopy(debug?: CheckDebug | null): string {
  if (debug?.captureBlank) {
    return "This check used the fallback path because the capture looks blank. OCR read 0 words. On Mac during npm start, turn on Screen Recording for Electron, then restart the session.";
  }
  if (debug?.ocrWords === 0) {
    return "This check used the fallback path. OCR read 0 words, so the label stayed ambiguous.";
  }
  if (debug?.reason === "low text") {
    return "This check used the fallback path. The capture had too little readable text, so the label stayed ambiguous.";
  }
  return "This check used the fallback path. The label stayed ambiguous.";
}

export function checkDebugCopy(debug: CheckDebug): string {
  const parts: string[] = [];
  if (debug.captureBlank) {
    parts.push("Capture looks blank");
  }
  if (debug.ocrWords !== null || debug.ocrBlocks !== null) {
    const words = debug.ocrWords ?? 0;
    const blocks = debug.ocrBlocks ?? 0;
    parts.push(`OCR ${words} word${words === 1 ? "" : "s"}, ${blocks} block${blocks === 1 ? "" : "s"}`);
  }
  if (debug.reason) {
    parts.push(`Reason: ${debug.reason}`);
  }
  parts.push(`Source: ${debug.source}`);
  parts.push(`Stage: ${stageTitle(debug.stage)}`);
  return parts.join(" · ");
}
