import { powerMonitor } from "electron";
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

export async function startTrackedSession(payload: SessionStart): Promise<{ ok: boolean; expansion: "off" }> {
  const endpoint = getSidecarEndpoint();
  if (!endpoint) return { ok: false, expansion: "off" };
  const request = sessionStartRequest(endpoint.port, endpoint.token, payload);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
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
    });
    if (!response.ok) return { ok: false };
    return normalizeSessionEnd(await response.json());
  } catch {
    console.log(JSON.stringify({ event: "session_end_failed" }));
    return { ok: false };
  }
}

export async function classifySession(payload: {
  subjects: string[];
  todos: { text: string }[];
  allowed?: string[];
  away?: boolean;
}): Promise<ClassifyResult> {
  const endpoint = getSidecarEndpoint();
  if (!endpoint) return unreachableClassify();
  const request = classifyRequest(endpoint.port, endpoint.token, payload);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });
    if (!response.ok) return unreachableClassify();
    return normalizeClassifyResult(await response.json());
  } catch {
    console.log(JSON.stringify({ event: "classification_failed" }));
    return unreachableClassify();
  }
}
