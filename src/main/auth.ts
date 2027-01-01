import {
  CognitoUserPool,
  CognitoUser,
  CognitoRefreshToken,
  AuthenticationDetails,
} from "amazon-cognito-identity-js";
import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { readJwtPayload } from "../jwtExpiry";
import { readBackendConfig } from "./backendConfig";
import { AuthRequiredError, createTokenSession, type StoredTokens } from "./sessionRefresh";

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

let userPool: CognitoUserPool | null = null;

function pool(): CognitoUserPool {
  if (!userPool) {
    const config = readBackendConfig();
    userPool = new CognitoUserPool({
      UserPoolId: config.userPoolId,
      ClientId: config.clientId,
    });
  }
  return userPool;
}

function tokenPath() {
  return path.join(app.getPath("userData"), "auth.enc");
}

function storeTokens(tokens: StoredTokens) {
  if (!safeStorage.isEncryptionAvailable()) return;
  fs.writeFileSync(tokenPath(), safeStorage.encryptString(JSON.stringify(tokens)));
}

function loadTokens(): StoredTokens | null {
  const file = tokenPath();
  if (!fs.existsSync(file)) return null;
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))) as Partial<StoredTokens>;
    if (!parsed.idToken || !parsed.accessToken || !parsed.refreshToken) return null;
    const username = parsed.username || emailFromIdToken(parsed.idToken);
    if (!username) return null;
    return {
      idToken: parsed.idToken,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      username,
    };
  } catch {
    return null;
  }
}

function clearTokens() {
  const file = tokenPath();
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

function emailFromIdToken(idToken: string): string {
  const payload = readJwtPayload(idToken);
  return typeof payload?.email === "string" ? normalizeEmail(payload.email) : "";
}

function subFromIdToken(idToken: string): string {
  const payload = readJwtPayload(idToken);
  return typeof payload?.sub === "string" ? payload.sub : "";
}

function refreshWithCognito(tokens: StoredTokens): Promise<StoredTokens> {
  const user = new CognitoUser({ Username: tokens.username, Pool: pool() });
  const refreshToken = new CognitoRefreshToken({ RefreshToken: tokens.refreshToken });
  return new Promise((resolve, reject) => {
    user.refreshSession(refreshToken, (err, session) => {
      if (err || !session) {
        reject(err ?? new Error("Refresh failed"));
        return;
      }
      resolve({
        idToken: session.getIdToken().getJwtToken(),
        accessToken: session.getAccessToken().getJwtToken(),
        refreshToken: session.getRefreshToken()?.getToken() || tokens.refreshToken,
        username: tokens.username,
      });
    });
  });
}

const session = createTokenSession({
  load: loadTokens,
  save: storeTokens,
  clear: clearTokens,
  refresh: refreshWithCognito,
});

export async function getValidIdToken(options: { forceRefresh?: boolean } = {}): Promise<string> {
  return session.getValidIdToken(options);
}

export { AuthRequiredError };

export function signUp(email: string, password: string) {
  return new Promise((resolve, reject) => {
    pool().signUp(normalizeEmail(email), password, [], [], (err, result) => {
      if (err) reject(err.message);
      else resolve({ userSub: result!.userSub });
    });
  });
}

export function confirmSignUp(email: string, code: string) {
  const user = new CognitoUser({
    Username: normalizeEmail(email),
    Pool: pool(),
  });
  return new Promise((resolve, reject) => {
    user.confirmRegistration(code, true, (err, result) => {
      if (err) reject(err.message);
      else resolve(result);
    });
  });
}

export function resendSignUp(email: string) {
  const user = new CognitoUser({
    Username: normalizeEmail(email),
    Pool: pool(),
  });
  return new Promise<void>((resolve, reject) => {
    user.resendConfirmationCode((err) => {
      if (err) reject(err.message);
      else resolve();
    });
  });
}

export function signIn(email: string, password: string) {
  const normalized = normalizeEmail(email);
  const user = new CognitoUser({ Username: normalized, Pool: pool() });
  const authDetails = new AuthenticationDetails({
    Username: normalized,
    Password: password,
  });
  return new Promise((resolve, reject) => {
    user.authenticateUser(authDetails, {
      onSuccess: (cognitoSession) => {
        storeTokens({
          idToken: cognitoSession.getIdToken().getJwtToken(),
          accessToken: cognitoSession.getAccessToken().getJwtToken(),
          refreshToken: cognitoSession.getRefreshToken().getToken(),
          username: normalized,
        });
        resolve({ email: normalized });
      },
      onFailure: (err) => reject(err.message),
    });
  });
}

export function storedEmail(): string | null {
  return loadTokens()?.username ?? null;
}

export async function getSession() {
  const tokens = loadTokens();
  if (!tokens) return null;
  try {
    const idToken = await getValidIdToken();
    const email = emailFromIdToken(idToken);
    const sub = subFromIdToken(idToken);
    if (!email) return null;
    return { email, sub, hasSession: true };
  } catch (error) {
    if (error instanceof AuthRequiredError) return null;
    throw error;
  }
}

export function signOut() {
  clearTokens();
}

export function forgotPassword(email: string) {
  const user = new CognitoUser({
    Username: normalizeEmail(email),
    Pool: pool(),
  });
  return new Promise<void>((resolve, reject) => {
    user.forgotPassword({
      onSuccess: () => resolve(),
      onFailure: (err) => reject(err.message),
      inputVerificationCode: () => resolve(),
    });
  });
}

export function confirmPassword(email: string, code: string, newPassword: string) {
  const user = new CognitoUser({
    Username: normalizeEmail(email),
    Pool: pool(),
  });
  return new Promise<void>((resolve, reject) => {
    user.confirmPassword(code.trim(), newPassword, {
      onSuccess: () => resolve(),
      onFailure: (err) => reject(err.message),
    });
  });
}
