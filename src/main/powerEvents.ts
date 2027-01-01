import { powerMonitor, type BrowserWindow } from "electron";
import { applyPowerEvent, initialPowerHold, type PowerHold } from "../sessionPower";
import { getSession } from "./auth";
import { saveSession } from "./apiClient";
import { retryPendingSessions } from "./pendingSession";
import { readActiveSessionCheckpoints, writeActiveSessionCheckpoint } from "./sessionCheckpoint";
import { sendToRenderers } from "./statusBus";
import { store } from "./store";

let hold: PowerHold = initialPowerHold();
let registered = false;

function flushCheckpoints(): void {
  for (const checkpoint of readActiveSessionCheckpoints(store)) {
    writeActiveSessionCheckpoint(checkpoint.userId, checkpoint.payload, store);
  }
}

async function retryPendingSaves(): Promise<void> {
  const session = await getSession();
  if (!session) return;
  await retryPendingSessions(session.email, saveSession, store);
}

function publish(action: ReturnType<typeof applyPowerEvent>["action"]): void {
  if (action.type === "none") return;
  if (action.type === "end-sleep") {
    sendToRenderers("session:power", {
      action: "end-sleep",
      endedAt: new Date(action.endedAtMs).toISOString(),
    });
    return;
  }
  sendToRenderers("session:power", { action: action.type });
}

function handle(event: Parameters<typeof applyPowerEvent>[1]): void {
  const next = applyPowerEvent(hold, event);
  hold = next.hold;
  if (next.action.type === "pause") flushCheckpoints();
  publish(next.action);
}

export function registerPowerEvents(win: BrowserWindow): void {
  if (registered) return;
  registered = true;

  powerMonitor.on("lock-screen", () => handle({ type: "lock" }));
  powerMonitor.on("unlock-screen", () => handle({ type: "unlock" }));
  powerMonitor.on("suspend", () => handle({ type: "suspend", atMs: Date.now() }));
  powerMonitor.on("resume", () => {
    handle({ type: "resume", atMs: Date.now() });
    void retryPendingSaves();
  });

  if (process.platform === "darwin") {
    powerMonitor.on("shutdown", () => {
      flushCheckpoints();
      sendToRenderers("session:power", { action: "checkpoint" });
    });
  }

  if (process.platform === "win32") {
    const flush = () => {
      flushCheckpoints();
      sendToRenderers("session:power", { action: "checkpoint" });
    };
    win.on("query-session-end", flush);
    win.on("session-end", flush);
  }
}
