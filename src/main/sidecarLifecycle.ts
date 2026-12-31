import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import {
  normalizeStage,
  type CheckStage,
  type EmbedderState,
} from "../checkerStatus";

export type ClassifyResult = {
  label: "on_task" | "off_task" | "ambiguous";
  confidence: number;
  reason: string;
  source: "embedding" | "fallback" | "head";
  fallbackStage: "domain" | "subject" | "todo" | "none" | null;
  stage: CheckStage;
  ocrBlocks: number | null;
  ocrWords: number | null;
  captureBlank: boolean;
};

export type SidecarStatus = {
  state: "stopped" | "starting" | "ready" | "restarting" | "error";
  error: string | null;
  port: number | null;
  embedder: EmbedderState;
};

export type PythonCandidate = {
  command: string;
  args: string[];
  version: string | null;
};

const SAFE_EVENTS = new Set([
  "ready",
  "classified",
  "capture_failed",
  "error",
  "ocr",
  "session_start",
  "session_end",
  "classify_busy",
]);

const CLASSIFY_REASONS = new Set([
  "embedding match",
  "allowed only",
  "low text",
  "mixed screen",
  "undecided",
  "head",
]);

export function acceptPythonVersion(version: string | null): boolean {
  return version === "3.11" || version === "3.12";
}

export function screenAccessPythonCandidates(
  platform: NodeJS.Platform,
  pythonOverride: string | null,
): { command: string; args: string[] }[] {
  const override = pythonOverride?.trim() || null;
  if (override) return [{ command: override, args: [] }];
  if (platform === "darwin") return [{ command: "python3.12", args: [] }];
  return pythonLaunchCandidates(platform);
}

export function pythonLaunchCandidates(
  platform: NodeJS.Platform,
): { command: string; args: string[] }[] {
  if (platform === "win32") {
    return [
      { command: "py", args: ["-3.12"] },
      { command: "py", args: ["-3.11"] },
      { command: "python", args: [] },
    ];
  }
  return [
    { command: "python3.12", args: [] },
    { command: "python3.11", args: [] },
    { command: "python3", args: [] },
  ];
}

export function probePythonVersion(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let proc: ChildProcess;
    try {
      proc = spawn(
        command,
        [...args, "-c", "import sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}')"],
        { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      );
    } catch {
      finish(null);
      return;
    }
    let out = "";
    proc.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    proc.on("error", () => finish(null));
    proc.on("exit", () => {
      const version = out.trim();
      finish(/^\d+\.\d+$/.test(version) ? version : null);
    });
    setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // probe already finished
      }
      finish(null);
    }, 4000).unref();
  });
}

export async function probedPythonCandidates(
  platform: NodeJS.Platform,
): Promise<PythonCandidate[]> {
  const found: PythonCandidate[] = [];
  for (const candidate of pythonLaunchCandidates(platform)) {
    found.push({ ...candidate, version: await probePythonVersion(candidate.command, candidate.args) });
  }
  return found;
}

export function selectPython(
  probed: readonly PythonCandidate[],
): { command: string; args: string[] } | { error: string } {
  for (const candidate of probed) {
    if (acceptPythonVersion(candidate.version)) {
      return { command: candidate.command, args: candidate.args };
    }
  }
  return {
    error: "Flowstate needs Python 3.12 or 3.11 on PATH. Python 3.14 is not supported.",
  };
}

export function packagedSidecarCandidates(
  resourcesPath: string,
  platform: NodeJS.Platform,
): string[] {
  const file = platform === "win32" ? "flowstate-sidecar.exe" : "flowstate-sidecar";
  return [
    path.join(resourcesPath, "sidecar", file),
    path.join(resourcesPath, "sidecar", "flowstate-sidecar", file),
  ];
}

export function resolveSidecarLaunch(input: {
  isPackaged: boolean;
  packagedBinary: string | null;
  scriptPath: string;
  pythonOverride: string | null;
  overrideVersion: string | null;
  probed: readonly PythonCandidate[];
}):
  | { kind: "binary"; command: string; args: string[] }
  | { kind: "python"; command: string; args: string[] }
  | { error: string } {
  if (input.pythonOverride) {
    if (!acceptPythonVersion(input.overrideVersion)) {
      return { error: "FLOWSTATE_PYTHON must be Python 3.12 or 3.11." };
    }
    return {
      kind: "python",
      command: input.pythonOverride,
      args: ["-u", input.scriptPath],
    };
  }
  if (input.packagedBinary) {
    return { kind: "binary", command: input.packagedBinary, args: [] };
  }
  if (input.isPackaged && !input.packagedBinary) {
    const selected = selectPython(input.probed);
    if ("error" in selected) {
      return { error: "The packaged capture service was not found, and Python 3.12 or 3.11 is not on PATH." };
    }
    return {
      kind: "python",
      command: selected.command,
      args: [...selected.args, "-u", input.scriptPath],
    };
  }
  const selected = selectPython(input.probed);
  if ("error" in selected) return selected;
  return {
    kind: "python",
    command: selected.command,
    args: [...selected.args, "-u", input.scriptPath],
  };
}

export function sidecarEnv(input: {
  base: NodeJS.ProcessEnv;
  token: string;
  resourcesDir?: string;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...input.base,
    FLOWSTATE_SIDECAR_TOKEN: input.token,
    FLOWSTATE_SIDECAR_PORT: "0",
  };
  if (input.resourcesDir) env.FLOWSTATE_RESOURCES_DIR = input.resourcesDir;
  return env;
}

export function parseReadyLine(line: string): { host: "127.0.0.1"; port: number } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.event !== "ready" || record.host !== "127.0.0.1") return null;
  if (
    typeof record.port !== "number" ||
    !Number.isInteger(record.port) ||
    record.port <= 0 ||
    record.port > 65535
  ) {
    return null;
  }
  return { host: "127.0.0.1", port: record.port };
}

export function healthRequest(port: number, token: string): {
  url: string;
  headers: { Authorization: string };
} {
  return {
    url: `http://127.0.0.1:${port}/health`,
    headers: { Authorization: `Bearer ${token}` },
  };
}

export type SessionStart = {
  sessionId: string;
  subjects: string[];
  todos: { text: string }[];
  allowed?: string[];
};

export function sessionStartRequest(
  port: number,
  token: string,
  payload: SessionStart,
): {
  url: string;
  method: "POST";
  headers: { Authorization: string; "Content-Type": string };
  body: string;
} {
  return {
    url: `http://127.0.0.1:${port}/session/start`,
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sessionId: payload.sessionId,
      subjects: payload.subjects,
      todos: payload.todos,
      allowed: payload.allowed ?? [],
    }),
  };
}

export function sessionEndRequest(
  port: number,
  token: string,
  sessionId: string,
): {
  url: string;
  method: "POST";
  headers: { Authorization: string; "Content-Type": string };
  body: string;
} {
  return {
    url: `http://127.0.0.1:${port}/session/end`,
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId }),
  };
}

export function normalizeSessionStart(body: unknown): { ok: boolean; expansion: "off" } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return { ok: record.ok === true, expansion: "off" };
}

export function normalizeSessionEnd(body: unknown): { ok: boolean } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return { ok: record.ok === true };
}

export function classifyRequest(
  port: number,
  token: string,
  payload: {
    subjects: string[];
    todos: { text: string }[];
    allowed?: string[];
    away?: boolean;
  },
): {
  url: string;
  method: "POST";
  headers: { Authorization: string; "Content-Type": string };
  body: string;
} {
  return {
    url: `http://127.0.0.1:${port}/classify`,
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  };
}

export function safeSidecarLine(line: string, token: string): string | null {
  if (!line.trim() || (token && line.includes(token))) return null;
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.event !== "string" || !SAFE_EVENTS.has(record.event)) return null;
  const safe: Record<string, string | number | null> = { event: record.event };
  for (const key of ["label", "source", "stage", "fallbackStage", "error", "host", "port", "python", "blocks", "words", "blank", "expansion"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) safe[key] = value;
    else if (value === null) safe[key] = null;
    else if (typeof value === "string" && value.length <= 80 && (!token || !value.includes(token))) {
      safe[key] = value;
    }
  }
  return JSON.stringify(safe);
}

export function normalizeClassifyResult(body: unknown): ClassifyResult {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const label =
    record.label === "on_task" || record.label === "off_task" || record.label === "ambiguous"
      ? record.label
      : "ambiguous";
  const confidence =
    typeof record.confidence === "number" && record.confidence >= 0 && record.confidence <= 1
      ? record.confidence
      : 0.5;
  const reason =
    typeof record.reason === "string" && CLASSIFY_REASONS.has(record.reason) ? record.reason : "no match";
  const source =
    record.source === "embedding" || record.source === "fallback" || record.source === "head"
      ? record.source
      : "fallback";
  const fallbackRaw = record.fallbackStage;
  const fallbackStage =
    fallbackRaw === "domain" || fallbackRaw === "subject" || fallbackRaw === "todo" || fallbackRaw === "none"
      ? fallbackRaw
      : source === "fallback"
        ? "none"
        : null;
  const safeReason = reason === "no match" ? "undecided" : reason;
  const ocrBlocks =
    typeof record.ocrBlocks === "number" && Number.isFinite(record.ocrBlocks) && record.ocrBlocks >= 0
      ? Math.floor(record.ocrBlocks)
      : null;
  const ocrWords =
    typeof record.ocrWords === "number" && Number.isFinite(record.ocrWords) && record.ocrWords >= 0
      ? Math.floor(record.ocrWords)
      : null;
  return {
    label,
    confidence,
    reason: safeReason,
    source,
    fallbackStage,
    stage: normalizeStage(record.stage, source),
    ocrBlocks,
    ocrWords,
    captureBlank: record.captureBlank === true,
  };
}

export function parseHealthBody(body: unknown): { ok: boolean; embedder: EmbedderState } {
  if (!body || typeof body !== "object") return { ok: false, embedder: "unknown" };
  const record = body as Record<string, unknown>;
  if (record.status !== "ok") return { ok: false, embedder: "unknown" };
  const embedder =
    record.embedder === "ready" || record.embedder === "missing" || record.embedder === "checksum"
      ? record.embedder
      : "unknown";
  return { ok: true, embedder };
}

export function unreachableClassify(): ClassifyResult {
  return {
    label: "ambiguous",
    confidence: 0.5,
    reason: "undecided",
    source: "fallback",
    fallbackStage: "none",
    stage: "degraded",
    ocrBlocks: null,
    ocrWords: null,
    captureBlank: false,
  };
}

export class SidecarSupervisor {
  crashes = 0;
  status: SidecarStatus = { state: "stopped", error: null, port: null, embedder: "unknown" };
  private quitting = false;

  markQuitting(): void {
    this.quitting = true;
  }

  markStarting(): void {
    this.status = {
      state: this.crashes > 0 ? "restarting" : "starting",
      error: null,
      port: null,
      embedder: "unknown",
    };
  }

  markReady(port: number, embedder: EmbedderState = "unknown"): void {
    this.status = { state: "ready", error: null, port, embedder };
  }

  markError(error: string): void {
    this.status = { state: "error", error, port: null, embedder: "unknown" };
  }

  unexpectedExit(): "restart" | "fail" | "ignore" {
    if (this.quitting) return "ignore";
    if (this.crashes === 0) {
      this.crashes = 1;
      this.status = { state: "restarting", error: null, port: null, embedder: "unknown" };
      return "restart";
    }
    this.crashes += 1;
    this.status = {
      state: "error",
      error: "Screen checks stopped. Restart Flowstate to try again.",
      port: null,
      embedder: "unknown",
    };
    return "fail";
  }

  resetForManualRetry(): void {
    this.quitting = false;
    this.crashes = 0;
    this.status = { state: "starting", error: null, port: null, embedder: "unknown" };
  }
}
