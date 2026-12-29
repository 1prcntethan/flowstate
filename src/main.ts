import { app, BrowserWindow, Menu } from "electron";
import started from "electron-squirrel-startup";
import "dotenv/config";
import { createWindow } from "./main/windows";
import { startPythonSidecar, stopPythonSidecarSync } from "./main/sidecar";
import { registerIpc } from "./main/ipc";
import { closeFocusWaveIndicator } from "./main/focusWaveWindow";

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
  closeFocusWaveIndicator();
  stopPythonSidecarSync();
});

process.on("SIGINT", () => {
  console.log("[shutdown] SIGINT received");
  stopPythonSidecarSync();
  app.quit();
  process.exit(0);
});

app.on("window-all-closed", () => {
  closeFocusWaveIndicator();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
