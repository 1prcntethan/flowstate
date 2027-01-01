import { app, BrowserWindow, Menu } from "electron";
import started from "electron-squirrel-startup";
import "dotenv/config";
import { createWindow, getMainWindow } from "./main/windows";
import { registerPowerEvents } from "./main/powerEvents";
import { startPythonSidecar, stopPythonSidecarSync } from "./main/sidecar";
import { registerIpc } from "./main/ipc";
import { store } from "./main/store";
import { readActiveSessionCheckpoints, writeActiveSessionCheckpoint } from "./main/sessionCheckpoint";

if (started) {
  app.quit();
}

registerIpc();

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  createWindow();
  const win = getMainWindow();
  if (win) registerPowerEvents(win);
  await startPythonSidecar();
});

app.on("before-quit", () => {
  for (const checkpoint of readActiveSessionCheckpoints(store)) {
    writeActiveSessionCheckpoint(checkpoint.userId, checkpoint.payload, store);
  }
  stopPythonSidecarSync();
});

process.on("SIGINT", () => {
  console.log("[shutdown] SIGINT received");
  stopPythonSidecarSync();
  app.quit();
  process.exit(0);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
