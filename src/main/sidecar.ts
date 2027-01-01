import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { killProcessTree } from "./processTree";
import type { EmbedderState } from "../checkerStatus";
import {
  SidecarSupervisor,
  healthRequest,
  parseHealthBody,
  packagedSidecarCandidates,
  parseReadyLine,
  probePythonVersion,
  probedPythonCandidates,
  resolveSidecarLaunch,
  safeSidecarLine,
  sidecarEnv,
  type SidecarStatus,
} from "./sidecarLifecycle";
import { sendToRenderers } from "./statusBus";

const supervisor = new SidecarSupervisor();
const ignoreExit = new Set<number>();
let token = "";
let child: ChildProcess | null = null;
let generation = 0;

export function getSidecarStatus(): SidecarStatus {
  return supervisor.status;
}

export function getSidecarEndpoint(): { port: number; token: string } | null {
  if (supervisor.status.state !== "ready" || supervisor.status.port === null || !token) return null;
  return { port: supervisor.status.port, token };
}

function publish(): void {
  sendToRenderers("sidecar:status", getSidecarStatus());
}

function scriptPath(): string {
  const fromApp = path.join(app.getAppPath(), "python", "server.py");
  if (fs.existsSync(fromApp)) return fromApp;
  return path.join(__dirname, "../../python/server.py");
}

function resourcesDir(): string | undefined {
  if (app.isPackaged) return process.resourcesPath;
  const dev = path.join(app.getAppPath(), "resources");
  return fs.existsSync(dev) ? dev : undefined;
}

export async function startPythonSidecar(): Promise<void> {
  if (!token) token = crypto.randomBytes(32).toString("hex");
  supervisor.markStarting();
  publish();
  await launch();
}

export async function retrySidecar(): Promise<SidecarStatus> {
  const pid = child?.pid;
  if (pid) {
    ignoreExit.add(generation);
    killProcessTree(process.platform, pid);
    child = null;
  }
  supervisor.resetForManualRetry();
  publish();
  await launch();
  return getSidecarStatus();
}

export function stopPythonSidecar(): void {
  supervisor.markQuitting();
  ignoreExit.add(generation);
  const pid = child?.pid;
  child = null;
  if (pid) killProcessTree(process.platform, pid);
}

export function stopPythonSidecarSync(): void {
  stopPythonSidecar();
}

async function launch(): Promise<void> {
  const gen = ++generation;
  const override = process.env.FLOWSTATE_PYTHON?.trim() || null;
  const overrideVersion = override ? await probePythonVersion(override, []) : null;
  const packaged =
    packagedSidecarCandidates(process.resourcesPath, process.platform).find((file) =>
      fs.existsSync(file),
    ) ?? null;
  const spec = resolveSidecarLaunch({
    isPackaged: app.isPackaged,
    packagedBinary: app.isPackaged ? packaged : null,
    scriptPath: scriptPath(),
    pythonOverride: override,
    overrideVersion,
    probed: override ? [] : await probedPythonCandidates(process.platform),
  });
  if ("error" in spec) {
    supervisor.markError(spec.error);
    publish();
    return;
  }

  let next: ChildProcess;
  try {
    next = spawn(spec.command, spec.args, {
      env: sidecarEnv({
        base: process.env,
        token,
        resourcesDir: resourcesDir(),
      }),
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    supervisor.markError("The capture service could not be started.");
    publish();
    return;
  }

  child = next;
  if (process.platform !== "win32") next.unref();
  let buffer = "";
  let sawReady = false;

  next.stdout?.on("data", (chunk: Buffer) => {
    if (gen !== generation) return;
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const safe = safeSidecarLine(line, token);
      if (safe && !app.isPackaged) console.log(safe);
      if (sawReady) continue;
      const ready = parseReadyLine(line);
      if (!ready) continue;
      sawReady = true;
      void confirmHealth(gen, ready.port);
    }
  });
  next.stderr?.on("data", () => {
    if (gen !== generation) return;
    console.log(JSON.stringify({ event: "sidecar_stderr" }));
  });
  next.on("error", () => {
    if (gen !== generation || ignoreExit.has(gen)) return;
    supervisor.markError("The capture service could not be started.");
    publish();
  });
  next.on("exit", () => {
    if (gen !== generation || ignoreExit.has(gen)) return;
    const action = supervisor.unexpectedExit();
    publish();
    if (action === "restart") void launch();
  });
}

async function confirmHealth(gen: number, port: number): Promise<void> {
  const request = healthRequest(port, token);
  let health: { ok: boolean; embedder: EmbedderState } = { ok: false, embedder: "unknown" };
  try {
    const response = await fetch(request.url, {
      headers: request.headers,
      signal: AbortSignal.timeout(8000),
    });
    health = response.ok ? parseHealthBody(await response.json()) : health;
  } catch {
    health = { ok: false, embedder: "unknown" };
  }
  if (gen !== generation || ignoreExit.has(gen)) return;
  if (health.ok) {
    supervisor.markReady(port, health.embedder);
    publish();
    return;
  }
  const pid = child?.pid;
  ignoreExit.add(gen);
  if (pid) killProcessTree(process.platform, pid);
  if (child?.pid === pid) child = null;
  const action = supervisor.unexpectedExit();
  publish();
  if (action === "restart") await launch();
}
