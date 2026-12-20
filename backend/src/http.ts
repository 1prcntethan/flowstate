import { callerId, type ApiEvent } from "./auth";
import { findForbiddenField } from "./privacy";

export type ApiResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

export function json(statusCode: number, body: unknown): ApiResult {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function unauthorized(): ApiResult {
  return json(401, { error: "Unauthorized" });
}

export function badRequest(error: string): ApiResult {
  return json(400, { error });
}

export function forbidden(error = "Forbidden"): ApiResult {
  return json(403, { error });
}

export function notFound(error = "Not found"): ApiResult {
  return json(404, { error });
}

export function conflict(error: string): ApiResult {
  return json(409, { error });
}

export function readJson(event: ApiEvent): { ok: true; value: unknown } | { ok: false; error: string } {
  if (event.body == null || event.body === "") return { ok: true, value: {} };
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, error: "Request body must be JSON" };
  }
}

export function guard(event: ApiEvent, payload: unknown): ApiResult | null {
  if (!callerId(event)) return unauthorized();
  const forbiddenField =
    findForbiddenField(payload) ??
    findForbiddenField(event.queryStringParameters ?? {}) ??
    findForbiddenField(event.pathParameters ?? {});
  if (forbiddenField) return badRequest(`Forbidden field: ${forbiddenField}`);
  return null;
}
