import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PASSWORD_MIN_LENGTH, PASSWORD_RULES, authErrorMessage, passwordPolicyError } from "../src/passwordPolicy";

const template = readFileSync(new URL("../backend/template.yaml", import.meta.url), "utf8");

describe("password policy", () => {
  it("matches the Cognito pool rules in the template", () => {
    expect(template).toContain(`MinimumLength: ${PASSWORD_MIN_LENGTH}`);
    expect(template).toContain("RequireUppercase: true");
    expect(template).toContain("RequireLowercase: true");
    expect(template).toContain("RequireNumbers: true");
    expect(template).toContain("RequireSymbols: true");
  });

  it("rejects passwords that miss a required character class", () => {
    expect(passwordPolicyError("Short1!")).toBe(PASSWORD_RULES);
    expect(passwordPolicyError("alllowercase1!")).toBe(PASSWORD_RULES);
    expect(passwordPolicyError("ALLUPPERCASE1!")).toBe(PASSWORD_RULES);
    expect(passwordPolicyError("NoNumberHere!")).toBe(PASSWORD_RULES);
    expect(passwordPolicyError("NoSymbolHere1")).toBe(PASSWORD_RULES);
    expect(passwordPolicyError("ValidPass12!")).toBeNull();
  });

  it("maps common Cognito sign-up errors to plain messages", () => {
    expect(authErrorMessage("Password did not conform with policy: Password not long enough")).toBe(PASSWORD_RULES);
    expect(authErrorMessage("User already exists")).toBe("An account with that email already exists.");
    expect(authErrorMessage(new Error("UsernameExistsException"))).toBe("An account with that email already exists.");
    expect(authErrorMessage("Invalid verification code provided, please try again.")).toBe("That code is incorrect.");
  });
});
