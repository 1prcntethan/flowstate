import { describe, expect, it } from "vitest";
import {
  INDICATOR_WINDOW,
  indicatorShouldBeOpen,
  indicatorWindowBounds,
  nextIndicatorSessionState,
} from "../src/focusWaveIndicator";

describe("focus wave indicator lifecycle", () => {
  it("opens only while a session is active and the user has not hidden it", () => {
    expect(indicatorShouldBeOpen({ sessionActive: true, userHidden: false })).toBe(true);
    expect(indicatorShouldBeOpen({ sessionActive: true, userHidden: true })).toBe(false);
    expect(indicatorShouldBeOpen({ sessionActive: false, userHidden: false })).toBe(false);
    expect(indicatorShouldBeOpen({ sessionActive: false, userHidden: true })).toBe(false);
  });

  it("starts with the stored hide preference, then closes when the session ends", () => {
    let state = { sessionActive: false, userHidden: true };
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
