import type { CheckLabel } from "./scoring";

export type WaveMood = "flowing" | "calm" | "drifting";

export type FocusWaveSource = {
  latestLabel: CheckLabel | null;
  trackingEnabled?: boolean;
  trackingPaused?: boolean;
  onBreak?: boolean;
  away?: boolean;
};

export type WaveVisual = {
  amplitude: number;
  speed: number;
  glow: number;
  warmth: number;
  coherence: number;
  stutter: number;
};

export type WavePoint = {
  x: number;
  y: number;
};

export const WAVE_VISUAL: Record<WaveMood, WaveVisual> = {
  flowing: {
    amplitude: 1,
    speed: 1.15,
    glow: 1,
    warmth: 1,
    coherence: 1,
    stutter: 0,
  },
  calm: {
    amplitude: 0.52,
    speed: 0.52,
    glow: 0.32,
    warmth: 0.58,
    coherence: 0.94,
    stutter: 0,
  },
  drifting: {
    amplitude: 0.4,
    speed: 0.34,
    glow: 0.16,
    warmth: 0.2,
    coherence: 0.58,
    stutter: 0.16,
  },
};

const FLOWING_PINK = { r: 206, g: 108, b: 129 };
const COOL_SLATE = { r: 122, g: 132, b: 148 };
const CALM_CREAM = { r: 214, g: 176, b: 168 };

/**
 * Map the session's existing focus state onto a wave mood.
 * Only a recorded off-task label, or away (already recorded as off task),
 * drifts. Ambiguous, missing, warming-up, paused, break, and untracked
 * sessions stay calm.
 */
export function waveMoodFromFocus(source: FocusWaveSource): WaveMood {
  if (source.trackingEnabled === false) return "calm";
  if (source.onBreak) return "calm";
  if (source.away === true || source.latestLabel === "off_task") return "drifting";
  if (source.trackingPaused) return "calm";
  if (source.latestLabel === "on_task") return "flowing";
  return "calm";
}

export function waveVisualForMood(mood: WaveMood): WaveVisual {
  return { ...WAVE_VISUAL[mood] };
}

export function lerpWaveVisual(from: WaveVisual, to: WaveVisual, t: number): WaveVisual {
  const k = Math.min(1, Math.max(0, t));
  return {
    amplitude: from.amplitude + (to.amplitude - from.amplitude) * k,
    speed: from.speed + (to.speed - from.speed) * k,
    glow: from.glow + (to.glow - from.glow) * k,
    warmth: from.warmth + (to.warmth - from.warmth) * k,
    coherence: from.coherence + (to.coherence - from.coherence) * k,
    stutter: from.stutter + (to.stutter - from.stutter) * k,
  };
}

export function waveMoodCaption(mood: WaveMood): string {
  if (mood === "flowing") return "On task";
  if (mood === "drifting") return "Off task";
  return "Settled";
}

function mixChannel(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * t);
}

export function waveStrokeColor(warmth: number): string {
  const t = Math.min(1, Math.max(0, warmth));
  const from = t < 0.5 ? COOL_SLATE : CALM_CREAM;
  const to = t < 0.5 ? CALM_CREAM : FLOWING_PINK;
  const local = t < 0.5 ? t * 2 : (t - 0.5) * 2;
  const r = mixChannel(from.r, to.r, local);
  const g = mixChannel(from.g, to.g, local);
  const b = mixChannel(from.b, to.b, local);
  return `rgb(${r}, ${g}, ${b})`;
}

function stutterOffset(time: number, nx: number, stutter: number, height: number): number {
  if (stutter <= 0) return 0;
  const step = Math.floor(time * 8);
  const n = Math.sin(step * 12.9898 + nx * 78.233) * 43758.5453;
  const frac = n - Math.floor(n);
  return (frac - 0.5) * 2 * stutter * height * 0.07;
}

/**
 * Sample a logo-like wave: a taller first crest, then a smaller second crest.
 */
export function sampleWavePoints(args: {
  width: number;
  height: number;
  time: number;
  visual: WaveVisual;
  phase?: number;
  samples?: number;
}): WavePoint[] {
  const samples = Math.max(8, args.samples ?? 48);
  const phase = args.phase ?? 0;
  const mid = args.height * 0.54;
  const amp = args.visual.amplitude * args.height * 0.42;
  const points: WavePoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const nx = i / samples;
    const t = args.time * args.visual.speed + phase;
    const crest1 = Math.sin((nx * 1.05 + t * 0.16) * Math.PI * 2);
    const crest2 = Math.sin((nx * 2.2 + t * 0.24 + 0.9) * Math.PI * 2) * 0.42;
    const firstPeak = Math.exp(-((nx - 0.27) ** 2) / 0.018) * 0.55;
    const envelope = 0.62 + 0.38 * Math.sin(nx * Math.PI);
    const y =
      mid -
      (crest1 + crest2 + firstPeak) * amp * envelope +
      stutterOffset(args.time, nx, args.visual.stutter, args.height);
    points.push({
      x: nx * args.width,
      y: Math.min(args.height - 2, Math.max(2, y)),
    });
  }
  return points;
}

const DRIFT_GAPS: Array<[number, number]> = [
  [0.3, 0.42],
  [0.6, 0.73],
];

export function inDriftGap(nx: number): boolean {
  return DRIFT_GAPS.some(([start, end]) => nx >= start && nx <= end);
}

function segmentKept(index: number, samples: number, coherence: number): boolean {
  if (coherence >= 0.9) return true;
  const nx = samples <= 0 ? 0 : index / samples;
  return !inDriftGap(nx);
}

function smoothSegment(points: WavePoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  }
  const parts = [`M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    parts.push(`Q${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`);
  }
  const last = points[points.length - 1];
  parts.push(`L${last.x.toFixed(2)} ${last.y.toFixed(2)}`);
  return parts.join(" ");
}

export function wavePathFromPoints(
  points: WavePoint[],
  coherence: number,
): string {
  if (points.length === 0) return "";
  if (coherence >= 0.9) return smoothSegment(points);
  const parts: string[] = [];
  let run: WavePoint[] = [];
  const flush = () => {
    if (run.length === 0) return;
    parts.push(smoothSegment(run));
    run = [];
  };
  const samples = Math.max(1, points.length - 1);
  for (let i = 0; i < points.length; i += 1) {
    const keep = i === 0 || i === points.length - 1 || segmentKept(i, samples, coherence);
    if (!keep) {
      flush();
      continue;
    }
    run.push(points[i]);
  }
  flush();
  return parts.join(" ");
}

export function buildWavePath(args: {
  width: number;
  height: number;
  time: number;
  visual: WaveVisual;
  phase?: number;
  samples?: number;
}): string {
  return wavePathFromPoints(sampleWavePoints(args), args.visual.coherence);
}

export function pathMoveCount(d: string): number {
  if (!d) return 0;
  return d.split("M").length - 1;
}

export function pathDrawCount(d: string): number {
  if (!d) return 0;
  return (d.match(/[MLQ]/g) ?? []).length;
}
