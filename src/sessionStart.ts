export type StartRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type SessionStartSources = {
  button: StartRect;
  durationLabel: string;
  durationMinutes: number;
  duration: StartRect | null;
  subjects: { text: string; rect: StartRect }[];
  tasks: { text: string; rect: StartRect }[];
};

export const SESSION_START_TIMING = {
  totalMs: 1000,
  revealMs: 900,
  waveRevealMs: 840,
  reducedMs: 220,
  reducedRevealMs: 80,
} as const;

let armed = false;
let consumed = false;
let sources: SessionStartSources | null = null;

export function resetSessionStartForTests(): void {
  armed = false;
  consumed = false;
  sources = null;
}

export function armSessionStart(): boolean {
  if (armed) return false;
  armed = true;
  consumed = false;
  return true;
}

export function sessionStartArmed(): boolean {
  return armed;
}

export function takeSessionStartMotion(): boolean {
  if (!armed || consumed) return false;
  consumed = true;
  return true;
}

export function finishSessionStart(): void {
  armed = false;
  consumed = false;
  sources = null;
}

export function rememberSessionStartSources(next: SessionStartSources): void {
  sources = next;
}

export function readSessionStartSources(): SessionStartSources | null {
  return sources;
}

export function rectFromElement(element: Element | null): StartRect | null {
  if (!(element instanceof HTMLElement)) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

export function captureSessionStartSources(durationMinutes: number, durationLabel: string): void {
  const button = rectFromElement(document.querySelector("[data-session-start]"));
  if (!button) return;
  const subjects = [...document.querySelectorAll("[data-session-subject]")].flatMap((element) => {
    const rect = rectFromElement(element);
    const text = element.textContent?.trim() ?? "";
    return rect && text ? [{ text, rect }] : [];
  });
  const tasks = [...document.querySelectorAll("[data-session-task]")].flatMap((element) => {
    const rect = rectFromElement(element);
    const text = element.querySelector("span")?.textContent?.trim() || element.textContent?.trim() || "";
    return rect && text ? [{ text, rect }] : [];
  });
  rememberSessionStartSources({
    button,
    durationLabel,
    durationMinutes,
    duration: rectFromElement(document.querySelector("[data-session-duration]")),
    subjects,
    tasks,
  });
}
