import type { WaveMood } from "./focusWave";

export const INDICATOR_WINDOW = {
  width: 196,
  height: 76,
  margin: 18,
} as const;

export type WorkArea = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type IndicatorBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const INDICATOR_CAPTURE_SETTLE_MS = 90;

export type IndicatorSessionState = {
  sessionActive: boolean;
  userHidden: boolean;
  miniMode: boolean;
  captureHidden: boolean;
};

export function indicatorShouldBeOpen(state: IndicatorSessionState): boolean {
  return state.sessionActive && !state.userHidden && !state.miniMode && !state.captureHidden;
}

export function indicatorVisibleInScreenRecording(state: IndicatorSessionState): boolean {
  return indicatorShouldBeOpen(state);
}

export function indicatorWindowBounds(
  workArea: WorkArea,
  size: { width: number; height: number; margin: number } = INDICATOR_WINDOW,
): IndicatorBounds {
  const width = Math.min(size.width, Math.max(120, workArea.width - size.margin * 2));
  const height = Math.min(size.height, Math.max(56, workArea.height - size.margin * 2));
  return {
    x: Math.round(workArea.x + workArea.width - width - size.margin),
    y: Math.round(workArea.y + workArea.height - height - size.margin),
    width,
    height,
  };
}

export function nextIndicatorSessionState(
  current: IndicatorSessionState,
  event:
    | { type: "session-start" }
    | { type: "session-end" }
    | { type: "hide" }
    | { type: "show" }
    | { type: "mini-enter" }
    | { type: "mini-exit" }
    | { type: "capture-start" }
    | { type: "capture-end" },
): IndicatorSessionState {
  if (event.type === "session-start") {
    return { ...current, sessionActive: true, captureHidden: false };
  }
  if (event.type === "session-end") {
    return { ...current, sessionActive: false, miniMode: false, captureHidden: false };
  }
  if (event.type === "hide") {
    return { ...current, userHidden: true };
  }
  if (event.type === "show") {
    return { ...current, userHidden: false };
  }
  if (event.type === "mini-enter") {
    return { ...current, miniMode: true };
  }
  if (event.type === "mini-exit") {
    return { ...current, miniMode: false };
  }
  if (event.type === "capture-start") {
    return { ...current, captureHidden: true };
  }
  return { ...current, captureHidden: false };
}

export function isWaveMood(value: unknown): value is WaveMood {
  return value === "flowing" || value === "calm" || value === "drifting";
}
