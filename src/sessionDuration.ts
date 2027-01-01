export const CUSTOM_SESSION_MIN_MINUTES = 1;
export const CUSTOM_SESSION_MAX_MINUTES = 480;

/** Whole minutes in the allowed custom range, or 0 when Start should stay disabled. */
export function customSessionMinutes(value: string): number {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const minutes = Number.parseInt(trimmed, 10);
  if (minutes < CUSTOM_SESSION_MIN_MINUTES || minutes > CUSTOM_SESSION_MAX_MINUTES) return 0;
  return minutes;
}
