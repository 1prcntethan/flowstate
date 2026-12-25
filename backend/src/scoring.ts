const POINT_SCALE = 10;
const BASE_RATE = 1;
const BONUS_MULTIPLIER = 1.3;
const BONUS_THRESHOLD_MIN = 45;
const RAMP_START = 95;
const RAMP_END = 99;
const RAMP_START_MULT = 1;
const RAMP_END_MULT = 1.3;
const PERFECT_MULT = 1.5;

function focusMultiplier(curvedScore: number): number {
  if (curvedScore >= 100) return PERFECT_MULT;
  if (curvedScore <= RAMP_START) return RAMP_START_MULT;
  const clamped = Math.min(curvedScore, RAMP_END);
  return RAMP_START_MULT + ((clamped - RAMP_START) / (RAMP_END - RAMP_START)) * (RAMP_END_MULT - RAMP_START_MULT);
}

/** Tracking-off sessions still earn from duration, at a sharply reduced rate. */
export const UNTRACKED_SCORE = 10;

/** Same coin formula as the desktop session scorer. `curvedScore` is the stored onTaskPercent. */
export function pointsFromScore(curvedScore: number, elapsed: number): number {
  const score = Math.max(0, Math.min(100, curvedScore));
  const minutes = Math.max(0, elapsed);
  const basePoints =
    minutes <= BONUS_THRESHOLD_MIN
      ? minutes * BASE_RATE
      : BONUS_THRESHOLD_MIN * BASE_RATE + (minutes - BONUS_THRESHOLD_MIN) * BASE_RATE * BONUS_MULTIPLIER;
  return Math.max(0, Math.round(basePoints * (score / 100) * focusMultiplier(score) * POINT_SCALE));
}

export function pointsFromUntracked(elapsed: number): number {
  return pointsFromScore(UNTRACKED_SCORE, elapsed);
}
