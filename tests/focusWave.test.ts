import { describe, expect, it } from "vitest";
import {
  WAVE_VIEW,
  WAVE_VISUAL,
  buildWavePath,
  lerpWaveVisual,
  inDriftGap,
  pathDrawCount,
  pathMoveCount,
  sampleWavePoints,
  waveMoodFromFocus,
  waveStrokeColor,
  waveStrokePad,
  waveVisualForMood,
} from "../src/focusWave";

describe("focus wave mood mapping", () => {
  it("flows only for a recorded on-task label", () => {
    expect(waveMoodFromFocus({ latestLabel: "on_task" })).toBe("flowing");
  });

  it("drifts only for off task or away", () => {
    expect(waveMoodFromFocus({ latestLabel: "off_task" })).toBe("drifting");
    expect(waveMoodFromFocus({ latestLabel: "on_task", away: true })).toBe("drifting");
  });

  it("keeps ambiguous, missing, paused, break, and untracked states calm", () => {
    expect(waveMoodFromFocus({ latestLabel: "ambiguous" })).toBe("calm");
    expect(waveMoodFromFocus({ latestLabel: null })).toBe("calm");
    expect(waveMoodFromFocus({ latestLabel: "on_task", trackingPaused: true })).toBe("calm");
    expect(waveMoodFromFocus({ latestLabel: "on_task", onBreak: true })).toBe("calm");
    expect(waveMoodFromFocus({ latestLabel: "on_task", trackingEnabled: false })).toBe("calm");
    expect(waveMoodFromFocus({ latestLabel: "ambiguous", away: false })).toBe("calm");
  });

  it("does not treat an ambiguous screen as off task", () => {
    expect(waveMoodFromFocus({ latestLabel: "ambiguous" })).not.toBe("drifting");
    expect(waveVisualForMood("calm").amplitude).toBeGreaterThan(WAVE_VISUAL.drifting.amplitude);
    expect(waveVisualForMood("calm").stutter).toBe(0);
  });
});

describe("focus wave visuals", () => {
  it("gives flowing more amplitude, glow, and warmth than drifting", () => {
    expect(WAVE_VISUAL.flowing.amplitude).toBeGreaterThan(WAVE_VISUAL.drifting.amplitude);
    expect(WAVE_VISUAL.flowing.glow).toBeGreaterThan(WAVE_VISUAL.drifting.glow);
    expect(WAVE_VISUAL.flowing.warmth).toBeGreaterThan(WAVE_VISUAL.drifting.warmth);
    expect(WAVE_VISUAL.drifting.coherence).toBeLessThan(WAVE_VISUAL.calm.coherence);
    expect(WAVE_VISUAL.drifting.amplitude).toBeGreaterThan(0.32);
    expect(WAVE_VISUAL.drifting.amplitude).toBeLessThan(WAVE_VISUAL.calm.amplitude);
    expect(WAVE_VISUAL.drifting.stutter).toBeLessThan(0.25);
  });

  it("lerps visual params so recovery can ease back in", () => {
    const mid = lerpWaveVisual(WAVE_VISUAL.drifting, WAVE_VISUAL.flowing, 0.5);
    expect(mid.amplitude).toBeGreaterThan(WAVE_VISUAL.drifting.amplitude);
    expect(mid.amplitude).toBeLessThan(WAVE_VISUAL.flowing.amplitude);
    expect(lerpWaveVisual(WAVE_VISUAL.calm, WAVE_VISUAL.flowing, 0).amplitude).toBe(
      WAVE_VISUAL.calm.amplitude,
    );
    expect(lerpWaveVisual(WAVE_VISUAL.calm, WAVE_VISUAL.flowing, 1).amplitude).toBe(
      WAVE_VISUAL.flowing.amplitude,
    );
  });

  it("cools the stroke as warmth drops", () => {
    expect(waveStrokeColor(1)).toBe("rgb(206, 108, 129)");
    expect(waveStrokeColor(0)).toBe("rgb(122, 132, 148)");
  });

  it("keeps two intentional gaps in a drifting wave instead of scattered specks", () => {
    expect(inDriftGap(0.36)).toBe(true);
    expect(inDriftGap(0.66)).toBe(true);
    expect(inDriftGap(0.1)).toBe(false);
    expect(inDriftGap(0.5)).toBe(false);
    expect(inDriftGap(0.9)).toBe(false);
  });

  it("breaks a drifting path into a few readable wave segments", () => {
    const flowing = buildWavePath({
      width: 320,
      height: 80,
      time: 1.2,
      visual: WAVE_VISUAL.flowing,
    });
    const drifting = buildWavePath({
      width: 320,
      height: 80,
      time: 1.2,
      visual: WAVE_VISUAL.drifting,
    });
    expect(pathMoveCount(flowing)).toBe(1);
    expect(pathMoveCount(drifting)).toBeGreaterThanOrEqual(2);
    expect(pathMoveCount(drifting)).toBeLessThanOrEqual(4);
    expect(pathDrawCount(drifting)).toBeGreaterThan(24);
  });

  it("keeps every variant inside its box, including stroke thickness", () => {
    const moods = ["flowing", "calm", "drifting"] as const;
    for (const view of Object.values(WAVE_VIEW)) {
      for (const mood of moods) {
        const visual = waveVisualForMood(mood);
        const pad = waveStrokePad(view.stroke);
        let minY = Infinity;
        let maxY = -Infinity;
        for (let time = 0; time <= 20; time += 0.2) {
          const points = sampleWavePoints({
            width: view.width,
            height: view.height,
            time,
            visual,
            samples: view.samples,
            stroke: view.stroke,
          });
          for (const point of points) {
            expect(point.x - view.stroke / 2).toBeGreaterThanOrEqual(0);
            expect(point.x + view.stroke / 2).toBeLessThanOrEqual(view.width);
            expect(point.y - view.stroke / 2).toBeGreaterThanOrEqual(0);
            expect(point.y + view.stroke / 2).toBeLessThanOrEqual(view.height);
            expect(point.y).toBeGreaterThanOrEqual(pad);
            expect(point.y).toBeLessThanOrEqual(view.height - pad);
            minY = Math.min(minY, point.y);
            maxY = Math.max(maxY, point.y);
          }
        }
        expect(maxY - minY).toBeGreaterThan(view.height * 0.18);
      }
    }
  });
});
