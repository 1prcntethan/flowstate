import type { Profile } from "./profile";
import { shiftDayKey } from "./rollups";

export function nextStreak(profile: Pick<Profile, "streak" | "todayKey">, todayKey: string): number {
  if (!profile.todayKey) return 1;
  if (profile.todayKey === todayKey) return Math.max(1, profile.streak);
  if (profile.todayKey === shiftDayKey(todayKey, -1)) return Math.max(0, profile.streak) + 1;
  return 1;
}

export function visibleStreak(profile: Pick<Profile, "streak" | "todayKey">, todayKey?: string): number {
  if (!todayKey || !profile.todayKey) return Math.max(0, profile.streak);
  if (profile.todayKey === todayKey || profile.todayKey === shiftDayKey(todayKey, -1)) {
    return Math.max(0, profile.streak);
  }
  return 0;
}
