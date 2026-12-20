export type BackendConfig = {
  apiUrl: string;
  userPoolId: string;
  clientId: string;
};

export class BackendConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackendConfigError";
  }
}

function readValue(env: NodeJS.ProcessEnv, name: string): string {
  return (env[name] ?? "").trim();
}

export function readBackendConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  const apiUrl = readValue(env, "FLOWSTATE_API_URL").replace(/\/+$/, "");
  const userPoolId = readValue(env, "FLOWSTATE_COGNITO_USER_POOL_ID");
  const clientId = readValue(env, "FLOWSTATE_COGNITO_CLIENT_ID");
  const missing = [
    !apiUrl ? "FLOWSTATE_API_URL" : "",
    !userPoolId ? "FLOWSTATE_COGNITO_USER_POOL_ID" : "",
    !clientId ? "FLOWSTATE_COGNITO_CLIENT_ID" : "",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new BackendConfigError(
      `FlowState API is not configured. Set ${missing.join(", ")} in .env.`,
    );
  }
  if (!/^https:\/\//.test(apiUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(apiUrl)) {
    throw new BackendConfigError("FLOWSTATE_API_URL must be an https URL.");
  }
  return { apiUrl, userPoolId, clientId };
}

export function backendConfigError(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    readBackendConfig(env);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
