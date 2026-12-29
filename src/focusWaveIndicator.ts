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

export type IndicatorSessionState = {
  sessionActive: boolean;
  userHidden: boolean;
};

export function indicatorShouldBeOpen(state: IndicatorSessionState): boolean {
  return state.sessionActive && !state.userHidden;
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
    | { type: "show" },
): IndicatorSessionState {
  if (event.type === "session-start") {
    return { sessionActive: true, userHidden: current.userHidden };
  }
  if (event.type === "session-end") {
    return { sessionActive: false, userHidden: current.userHidden };
  }
  if (event.type === "hide") {
    return { ...current, userHidden: true };
  }
  return { ...current, userHidden: false };
}

export function isWaveMood(value: unknown): value is WaveMood {
  return value === "flowing" || value === "calm" || value === "drifting";
}
