import type { CheckInterval } from "./scoring";
import type { TodoItem } from "./todos";

export type { TodoItem };

export type BreakMode = 'pomodoro' | 'manual'

export type SessionConfig = {
  subject: string
  subjects: string[]
  durationMinutes: number
  breakMode: BreakMode
  todos: TodoItem[]
  trackingEnabled: boolean
  /** Omitted draws follow the session length. An explicit range replaces that. */
  checkInterval?: CheckInterval
}

export type User = {
  id: string
  name: string
  username: string | null
  coins: number
  streak: number
  subjects: string[]
  avatarUrl: string | null
  usernameChangedAt: string | null
  todos: TodoItem[]
}

export type UserCosmetics = {
  equippedThemeId: string
  equippedAvatarFrameId: string | null
  equippedCompanionId: string | null
  equippedTimerStyleId: string | null
  ownedItemIds: string[]
}

export type Session = {
  sessionId: string;
  subject: string;
  durationMinutes: number;
  focusScore: number | null;
  pointsEarned: number;
  trackingEnabled?: boolean;
  noData?: boolean;
};