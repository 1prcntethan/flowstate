import { idTokenNeedsRefresh } from "../jwtExpiry";

export type StoredTokens = {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  username: string;
};

export class AuthRequiredError extends Error {
  constructor(message = "Sign in required") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

export function createTokenSession(options: {
  load: () => StoredTokens | null;
  save: (tokens: StoredTokens) => void;
  clear: () => void;
  refresh: (tokens: StoredTokens) => Promise<StoredTokens>;
  now?: () => number;
}) {
  let inFlight: Promise<string> | null = null;

  async function refreshOnce(tokens: StoredTokens): Promise<string> {
    if (!inFlight) {
      inFlight = (async () => {
        try {
          const next = await options.refresh(tokens);
          options.save(next);
          return next.idToken;
        } catch {
          options.clear();
          throw new AuthRequiredError();
        } finally {
          inFlight = null;
        }
      })();
    }
    return inFlight;
  }

  return {
    async getValidIdToken(input: { forceRefresh?: boolean } = {}): Promise<string> {
      const tokens = options.load();
      if (!tokens?.idToken || !tokens.refreshToken || !tokens.username) {
        throw new AuthRequiredError();
      }
      const now = options.now?.() ?? Date.now();
      if (!input.forceRefresh && !idTokenNeedsRefresh(tokens.idToken, now)) {
        return tokens.idToken;
      }
      return refreshOnce(tokens);
    },
  };
}
