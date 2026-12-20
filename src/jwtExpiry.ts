const REFRESH_SKEW_MS = 5 * 60 * 1000;

export function readJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const parsed = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function jwtExpiresAtMs(token: string): number | null {
  const payload = readJwtPayload(token);
  return typeof payload?.exp === "number" && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
}

export function idTokenNeedsRefresh(token: string, nowMs = Date.now()): boolean {
  const expiresAt = jwtExpiresAtMs(token);
  if (expiresAt == null) return true;
  return expiresAt - nowMs <= REFRESH_SKEW_MS;
}
