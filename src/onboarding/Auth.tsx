import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { PASSWORD_RULES, authErrorMessage, passwordPolicyError } from "../passwordPolicy";
import styles from "./Auth.module.css";

type Mode = "login" | "signup-details" | "signup-verify" | "forgot" | "forgot-code";

type Props = {
  onExistingAccount: () => void;
  onNewAccount: () => void;
};

export default function Auth({ onExistingAccount, onNewAccount }: Props) {
  const { login, signUp, confirmSignUp, beginCompletingSignup, resendSignUp, forgotPassword, confirmPassword } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setError("");
    setNotice("");
    setLoading(true);
    try {
      await fn();
    } catch (err: unknown) {
      setError(authErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = () =>
    run(async () => {
      await login(email, password);
      onExistingAccount();
    });
  const handleSignUp = () => {
    const problem = passwordPolicyError(password);
    if (problem) {
      setError(problem);
      setNotice("");
      return;
    }
    return run(async () => {
      await signUp(email, password);
      setMode("signup-verify");
    });
  };
  const handleVerify = () =>
    run(async () => {
      await confirmSignUp(email, code);
      await login(email, password);
      beginCompletingSignup();
      onNewAccount();
    });
  const handleResend = () =>
    run(async () => {
      await resendSignUp(email);
      setNotice("We sent a new verification code.");
    });
  const handleForgot = () =>
    run(async () => {
      await forgotPassword(email);
      setMode("forgot-code");
      setNotice("If that email has an account, we sent a reset code.");
    });
  const handleReset = () => {
    const problem = passwordPolicyError(newPassword);
    if (problem) {
      setError(problem);
      setNotice("");
      return;
    }
    return run(async () => {
      await confirmPassword(email, code, newPassword);
      setPassword(newPassword);
      setMode("login");
      setNotice("Password updated. Sign in with your new password.");
    });
  };

  const title =
    mode === "login"
      ? "Welcome back"
      : mode === "forgot" || mode === "forgot-code"
        ? "Reset your password"
        : "Create your account";
  const subtitle =
    mode === "login"
      ? "Sign in to sync your points and streaks."
      : mode === "forgot" || mode === "forgot-code"
        ? "We’ll email a code so you can choose a new password."
        : "Sync points, add friends, and track points across devices.";

  return (
    <div className="page">
      <div className={styles.container}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.subtitle}>{subtitle}</p>

        {(mode === "login" || mode === "signup-details" || mode === "forgot" || mode === "forgot-code") && (
          <input
            className={styles.input}
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}

        {(mode === "login" || mode === "signup-details") && (
          <input
            className={styles.input}
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}

        {mode === "signup-details" && <p className={styles.helper}>{PASSWORD_RULES}</p>}

        {(mode === "signup-verify" || mode === "forgot-code") && (
          <>
            <p className={styles.helper}>Enter the code sent to {email}</p>
            <input
              className={styles.input}
              type="text"
              placeholder="Verification code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </>
        )}

        {mode === "forgot-code" && (
          <input
            className={styles.input}
            type="password"
            placeholder="New password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        )}

        {mode === "forgot-code" && <p className={styles.helper}>{PASSWORD_RULES}</p>}

        {notice && <p className={styles.helper}>{notice}</p>}
        {error && <p className={styles.error}>{error}</p>}

        <button
          className={styles.primaryBtn}
          disabled={loading}
          onClick={
            mode === "login"
              ? handleLogin
              : mode === "signup-details"
                ? handleSignUp
                : mode === "signup-verify"
                  ? handleVerify
                  : mode === "forgot"
                    ? handleForgot
                    : handleReset
          }
        >
          {loading
            ? "Please wait…"
            : mode === "login"
              ? "Sign in"
              : mode === "signup-details"
                ? "Continue with email →"
                : mode === "signup-verify"
                  ? "Verify"
                  : mode === "forgot"
                    ? "Send reset code"
                    : "Update password"}
        </button>

        {mode === "login" && (
          <>
            <button
              className={styles.linkBtn}
              onClick={() => {
                setMode("forgot");
                setError("");
                setNotice("");
              }}
            >
              Forgot password?
            </button>
            <button
              className={styles.linkBtn}
              onClick={() => {
                setMode("signup-details");
                setError("");
                setNotice("");
              }}
            >
              Don't have an account? Sign up
            </button>
          </>
        )}
        {mode === "signup-details" && (
          <button
            className={styles.linkBtn}
            onClick={() => {
              setMode("login");
              setError("");
              setNotice("");
            }}
          >
            Already have an account? Sign in
          </button>
        )}
        {mode === "signup-verify" && (
          <button className={styles.linkBtn} disabled={loading} onClick={handleResend}>
            Resend code
          </button>
        )}
        {(mode === "forgot" || mode === "forgot-code" || mode === "signup-verify") && (
          <button
            className={styles.linkBtn}
            onClick={() => {
              setMode("login");
              setError("");
              setNotice("");
            }}
          >
            Back to sign in
          </button>
        )}
      </div>
    </div>
  );
}
