import { powerMonitor } from "electron";
import { createSingleFlight, isSkipped } from "../checkFlight";
import { CLASSIFY_TIMEOUT_MS, SESSION_TIMEOUT_MS } from "../scoring";
import { getSidecarEndpoint } from "./sidecar";
import {
  classifyRequest,
  normalizeClassifyResult,
  normalizeSessionEnd,
  normalizeSessionStart,
  sessionEndRequest,
  sessionStartRequest,
  unreachableClassify,
  type ClassifyResult,
  type SessionStart,
} from "./sidecarLifecycle";

export function getSystemIdleTime() {
  return powerMonitor.getSystemIdleTime();
}

const classifyFlight = createSingleFlight();

export async function startTrackedSession(payload: SessionStart): Promise<{ ok: boolean; expansion: "off" }> {
  const endpoint = getSidecarEndpoint();
  if (!endpoint) return { ok: false, expansion: "off" };
  const request = sessionStartRequest(endpoint.port, endpoint.token, payload);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false, expansion: "off" };
    return normalizeSessionStart(await response.json());
  } catch {
    console.log(JSON.stringify({ event: "session_start_failed" }));
    return { ok: false, expansion: "off" };
  }
}

export async function endTrackedSession(sessionId: string): Promise<{ ok: boolean }> {
  const endpoint = getSidecarEndpoint();
  if (!endpoint) return { ok: false };
  const request = sessionEndRequest(endpoint.port, endpoint.token, sessionId);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false };
    return normalizeSessionEnd(await response.json());
  } catch {
    console.log(JSON.stringify({ event: "session_end_failed" }));
    return { ok: false };
  }
}

async function classifyOnce(payload: {
  subjects: string[];
  todos: { text: string }[];
  allowed?: string[];
  away?: boolean;
}): Promise<ClassifyResult | { skipped: true }> {
  const endpoint = getSidecarEndpoint();
  if (!endpoint) return unreachableClassify();
  const request = classifyRequest(endpoint.port, endpoint.token, payload);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
    });
    if (response.status === 429) return { skipped: true };
    if (!response.ok) return unreachableClassify();
    return normalizeClassifyResult(await response.json());
  } catch {
    console.log(JSON.stringify({ event: "classification_failed" }));
    return unreachableClassify();
  }
}

export async function classifySession(payload: {
  subjects: string[];
  todos: { text: string }[];
  allowed?: string[];
  away?: boolean;
}): Promise<ClassifyResult | { skipped: true }> {
  const outcome = await classifyFlight(() => classifyOnce(payload));
  if (isSkipped(outcome)) {
    console.log(JSON.stringify({ event: "check_skipped" }));
    return outcome;
  }
  return outcome;
}
