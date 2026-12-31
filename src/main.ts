import { app, BrowserWindow, Menu } from "electron";
import started from "electron-squirrel-startup";
import "dotenv/config";
import { createWindow } from "./main/windows";
import { startPythonSidecar, stopPythonSidecarSync } from "./main/sidecar";
import { registerIpc } from "./main/ipc";
import { store } from "./main/store";
import { readActiveSessionCheckpoint, writeActiveSessionCheckpoint } from "./main/sessionCheckpoint";

if (started) {
  app.quit();
}

registerIpc();

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  createWindow();
  await startPythonSidecar();
});

app.on("before-quit", () => {
  const checkpoint = readActiveSessionCheckpoint(store);
  if (checkpoint) writeActiveSessionCheckpoint(checkpoint.userId, checkpoint.payload, store);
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
