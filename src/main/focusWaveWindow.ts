import { BrowserWindow, screen } from "electron";
import path from "node:path";
import { store } from "./store";
import {
  indicatorShouldBeOpen,
  indicatorWindowBounds,
  isWaveMood,
} from "../focusWaveIndicator";
import type { WaveMood } from "../focusWave";

const HIDDEN_KEY = "focusWaveIndicatorHidden";

let indicatorWindow: BrowserWindow | null = null;
let sessionActive = false;
let currentMood: WaveMood = "calm";

export function readIndicatorHidden(): boolean {
  return store.get(HIDDEN_KEY, false) === true;
}

export function writeIndicatorHidden(hidden: boolean): boolean {
  store.set(HIDDEN_KEY, hidden);
  return hidden;
}

function indicatorUrl(): { kind: "url"; value: string } | { kind: "file"; value: string } {
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    const url = new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    url.searchParams.set("view", "indicator");
    return { kind: "url", value: url.toString() };
  }
  return {
    kind: "file",
    value: path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
  };
}

function sendMood() {
  if (!indicatorWindow || indicatorWindow.isDestroyed()) return;
  indicatorWindow.webContents.send("focusWave:state", { mood: currentMood });
}

function destroyIndicator() {
  if (!indicatorWindow) return;
  if (!indicatorWindow.isDestroyed()) indicatorWindow.close();
  indicatorWindow = null;
}

function createIndicator() {
  if (indicatorWindow && !indicatorWindow.isDestroyed()) {
    sendMood();
    if (!indicatorWindow.isVisible()) indicatorWindow.showInactive();
    return;
  }

  const bounds = indicatorWindowBounds(screen.getPrimaryDisplay().workArea);
  const isMac = process.platform === "darwin";
  indicatorWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    show: false,
    backgroundColor: "#00000000",
    ...(isMac ? { type: "panel", hiddenInMissionControl: true } : { thickFrame: false }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });

  indicatorWindow.setAlwaysOnTop(true, "floating");
  indicatorWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  indicatorWindow.setContentProtection(true);
  indicatorWindow.setMenuBarVisibility(false);

  indicatorWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });

  const target = indicatorUrl();
  if (target.kind === "url") {
    void indicatorWindow.loadURL(target.value);
  } else {
    void indicatorWindow.loadFile(target.value, { query: { view: "indicator" } });
  }

  indicatorWindow.once("ready-to-show", () => {
    if (!indicatorWindow || indicatorWindow.isDestroyed()) return;
    sendMood();
    indicatorWindow.showInactive();
  });

  indicatorWindow.on("closed", () => {
    indicatorWindow = null;
  });
}

function syncIndicator() {
  if (indicatorShouldBeOpen({ sessionActive, userHidden: readIndicatorHidden() })) {
    createIndicator();
    return;
  }
  destroyIndicator();
}

export function setFocusWaveSession(active: boolean, mood?: unknown) {
  sessionActive = active;
  if (isWaveMood(mood)) currentMood = mood;
  if (!active) currentMood = "calm";
  syncIndicator();
}

export function setFocusWaveMood(mood: unknown) {
  if (!isWaveMood(mood)) return currentMood;
  currentMood = mood;
  sendMood();
  return currentMood;
}

export function setFocusWaveHidden(hidden: boolean) {
  writeIndicatorHidden(hidden);
  syncIndicator();
  return hidden;
}

export function hideFocusWaveIndicator() {
  return setFocusWaveHidden(true);
}

export function closeFocusWaveIndicator() {
  sessionActive = false;
  currentMood = "calm";
  destroyIndicator();
}
