export const PASSWORD_MIN_LENGTH = 12;

export const PASSWORD_RULES =
  "Use at least 12 characters, with an uppercase letter, a lowercase letter, a number, and a symbol.";

const SYMBOL = /[\^$*.[\]{}()?"!@#%&/\\,><':;|_~`=+-]/;

export function passwordPolicyError(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return PASSWORD_RULES;
  if (!/[A-Z]/.test(password)) return PASSWORD_RULES;
  if (!/[a-z]/.test(password)) return PASSWORD_RULES;
  if (!/[0-9]/.test(password)) return PASSWORD_RULES;
  if (!SYMBOL.test(password)) return PASSWORD_RULES;
  return null;
}

export function authErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const text = raw.toLowerCase();
  if (text.includes("invalidpasswordexception") || text.includes("password did not conform") || text.includes("password not long enough")) {
    return PASSWORD_RULES;
  }
  if (text.includes("usernameexistsexception") || text.includes("already exists")) {
    return "An account with that email already exists.";
  }
  if (text.includes("codemismatchexception") || text.includes("invalid verification code")) {
    return "That code is incorrect.";
  }
  if (text.includes("expiredcodeexception") || text.includes("code has expired")) {
    return "That code has expired. Request a new one.";
  }
  if (text.includes("usernotconfirmedexception")) {
    return "Confirm your email before signing in.";
  }
  if (text.includes("notauthorizedexception") || text.includes("incorrect username or password")) {
    return "Email or password is incorrect.";
  }
  if (text.includes("limitexceededexception") || text.includes("attempt limit exceeded")) {
    return "Too many attempts. Try again later.";
  }
  if (text.includes("invalidparameterexception")) {
    return "Check the email and password and try again.";
  }
  return raw;
}
