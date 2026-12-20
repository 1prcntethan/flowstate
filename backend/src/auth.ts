type JwtClaims = {
  sub?: unknown;
};

type Authorizer = {
  jwt?: {
    claims?: JwtClaims;
  };
};

export type ApiEvent = {
  body?: string | null;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string | undefined> | null;
  pathParameters?: Record<string, string | undefined> | null;
  requestContext?: {
    authorizer?: Authorizer;
  };
};

export function callerId(event: ApiEvent): string | null {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== "string") return null;
  const trimmed = sub.trim();
  return trimmed.length > 0 ? trimmed : null;
}
