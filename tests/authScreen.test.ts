import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/auth/AuthContext", () => ({
  useAuth: () => ({
    login: async () => undefined,
    signUp: async () => ({ userSub: "sub" }),
    confirmSignUp: async () => undefined,
    beginCompletingSignup: () => undefined,
    resendSignUp: async () => undefined,
    forgotPassword: async () => undefined,
    confirmPassword: async () => undefined,
  }),
}));

describe("auth screen", () => {
  it("offers email sign-in without a Google placeholder", async () => {
    const { default: Auth } = await import("../src/onboarding/Auth");
    const html = renderToStaticMarkup(
      createElement(Auth, {
        onExistingAccount: () => undefined,
        onNewAccount: () => undefined,
      }),
    );
    expect(html).toContain("Welcome back");
    expect(html).toContain("Sign in");
    expect(html).toContain("Email address");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain("Coming soon");
    expect(html).not.toContain(">or<");
  });
});
