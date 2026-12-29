import { describe, expect, it } from "vitest";
import {
  INDICATOR_WINDOW,
  indicatorShouldBeOpen,
  indicatorVisibleInScreenRecording,
  indicatorWindowBounds,
  nextIndicatorSessionState,
  type IndicatorSessionState,
} from "../src/focusWaveIndicator";

const idle: IndicatorSessionState = {
  sessionActive: false,
  userHidden: false,
  miniMode: false,
  captureHidden: false,
};

describe("focus wave indicator lifecycle", () => {
  it("opens only while a session is active and the user has not hidden it", () => {
    expect(indicatorShouldBeOpen({ ...idle, sessionActive: true })).toBe(true);
    expect(indicatorShouldBeOpen({ ...idle, sessionActive: true, userHidden: true })).toBe(false);
    expect(indicatorShouldBeOpen({ ...idle, sessionActive: false })).toBe(false);
  });

  it("stays visible for ordinary screen recordings while a session is showing it", () => {
    const showing = { ...idle, sessionActive: true };
    expect(indicatorVisibleInScreenRecording(showing)).toBe(true);
    expect(indicatorVisibleInScreenRecording({ ...showing, captureHidden: true })).toBe(false);
  });

  it("hides during mini mode so two floating session widgets are not on screen", () => {
    let state = nextIndicatorSessionState({ ...idle, userHidden: false }, { type: "session-start" });
    expect(indicatorShouldBeOpen(state)).toBe(true);
    state = nextIndicatorSessionState(state, { type: "mini-enter" });
    expect(indicatorShouldBeOpen(state)).toBe(false);
    state = nextIndicatorSessionState(state, { type: "mini-exit" });
    expect(indicatorShouldBeOpen(state)).toBe(true);
  });

  it("hides only for the capture window, then restores the indicator", () => {
    let state = nextIndicatorSessionState(idle, { type: "session-start" });
    state = nextIndicatorSessionState(state, { type: "capture-start" });
    expect(indicatorShouldBeOpen(state)).toBe(false);
    state = nextIndicatorSessionState(state, { type: "capture-end" });
    expect(indicatorShouldBeOpen(state)).toBe(true);
  });

  it("starts with the stored hide preference, then closes when the session ends", () => {
    let state = { ...idle, userHidden: true };
    state = nextIndicatorSessionState(state, { type: "session-start" });
    expect(indicatorShouldBeOpen(state)).toBe(false);
    state = nextIndicatorSessionState(state, { type: "show" });
    expect(indicatorShouldBeOpen(state)).toBe(true);
    state = nextIndicatorSessionState(state, { type: "hide" });
    expect(indicatorShouldBeOpen(state)).toBe(false);
    state = nextIndicatorSessionState(state, { type: "show" });
    state = nextIndicatorSessionState(state, { type: "session-end" });
    expect(state.sessionActive).toBe(false);
    expect(indicatorShouldBeOpen(state)).toBe(false);
  });

  it("places the indicator in the bottom-right of the work area", () => {
    const bounds = indicatorWindowBounds({ x: 0, y: 25, width: 1440, height: 875 });
    expect(bounds.width).toBe(INDICATOR_WINDOW.width);
    expect(bounds.height).toBe(INDICATOR_WINDOW.height);
    expect(bounds.x).toBe(1440 - INDICATOR_WINDOW.width - INDICATOR_WINDOW.margin);
    expect(bounds.y).toBe(25 + 875 - INDICATOR_WINDOW.height - INDICATOR_WINDOW.margin);
  });
});
