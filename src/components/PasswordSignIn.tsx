
import { useState } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type LoginMode = "signIn" | "reset" | "verify";

export function PasswordSignIn() {
  const { signIn } = useAuthActions();

  const [mode, setMode] = useState<LoginMode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function changeMode(nextMode: LoginMode) {
    setMode(nextMode);
    setError("");
    setMessage("");
    setPassword("");
    setCode("");
    setNewPassword("");
    setConfirmPassword("");
  }

  return (
    <form
      className="space-y-4 text-left w-full max-w-sm mx-auto"
      onSubmit={async (e) => {
        e.preventDefault();

        if (busy) return;

        setBusy(true);
        setError("");
        setMessage("");

        const cleanEmail = email.trim().toLowerCase();

        try {
          if (mode === "signIn") {
            await signIn("password", {
              email: cleanEmail,
              password,
              flow: "signIn",
            });

            setPassword("");
          } else if (mode === "reset") {
            await signIn("password", {
              email: cleanEmail,
              flow: "reset",
            });

            changeMode("verify");

            setMessage(
              "If this account is eligible for recovery, a code will be sent to its email address."
            );
          } else if (mode === "verify") {
            if (newPassword.length < 12) {
              throw new Error(
                "Your password must contain at least 12 characters."
              );
            }

            if (newPassword.length > 128) {
              throw new Error(
                "Your password must not exceed 128 characters."
              );
            }

            if (newPassword !== confirmPassword) {
              throw new Error("Passwords do not match.");
            }

            await signIn("password", {
              email: cleanEmail,
              code: code.trim(),
              newPassword,
              flow: "reset-verification",
            });

            changeMode("signIn");

            setMessage(
              "Password reset successful."
            );
          }
        } catch {
          if (mode === "signIn") {
            setError(
              "Could not sign in. Check your email and password, or try again later."
            );
          } else if (mode === "reset") {
            setError(
              "Unable to request password recovery. Try again later or contact admin."
            );
          } else {
            setError(
              newPassword.length < 12
                ? "Use at least 12 characters."
                : newPassword.length > 128
                ? "Use no more than 128 characters."
                : newPassword !== confirmPassword
                ? "Passwords do not match."
                : "Password reset failed. Check your recovery code or request a new one."
            );
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-base font-semibold">
        {mode === "signIn"
          ? "Sign in to BESTBRYT Fuel"
          : mode === "reset"
          ? "Recover your password"
          : "Create a new password"}
      </p>

      <p className="text-sm text-muted-foreground">
        {mode === "signIn"
          ? "Enter your registered email and password."
          : mode === "reset"
          ? "Enter your registered email to receive a recovery code."
          : "Enter the recovery code sent to your email."}
      </p>

      <div className="space-y-1">
        <Label htmlFor="login-email">Email</Label>

        <Input
          id="login-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          disabled={busy || mode === "verify"}
        />
      </div>

      {mode === "signIn" && (
        <div className="space-y-1">
          <Label htmlFor="login-password">
            Password
          </Label>

          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            disabled={busy}
          />
        </div>
      )}

      {mode === "verify" && (
        <>
          <div className="space-y-1">
            <Label htmlFor="recovery-code">
              Recovery code
            </Label>

            <Input
              id="recovery-code"
              type="text"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              disabled={busy}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="new-password">
              New password
            </Label>

            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) =>
                setNewPassword(e.target.value)
              }
              minLength={12}
              maxLength={128}
              required
              disabled={busy}
            />

            <p className="text-xs text-muted-foreground">
              Use at least 12 characters.
            </p>
          </div>

          <div className="space-y-1">
            <Label htmlFor="confirm-password">
              Confirm new password
            </Label>

            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) =>
                setConfirmPassword(e.target.value)
              }
              minLength={12}
              maxLength={128}
              required
              disabled={busy}
            />
          </div>
        </>
      )}

      {error && (
        <p
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {message && (
        <p
          role="status"
          className="text-sm text-green-600"
        >
          {message}
        </p>
      )}

      <Button
        type="submit"
        className="w-full"
        disabled={busy}
      >
        {busy
          ? "Please wait..."
          : mode === "signIn"
          ? "Sign in"
          : mode === "reset"
          ? "Send recovery code"
          : "Reset password"}
      </Button>

      {mode === "signIn" ? (
        <>
          <button
            type="button"
            className="w-full text-sm font-medium text-primary hover:underline"
            disabled={busy}
            onClick={() => changeMode("reset")}
          >
            Forgot Password?
          </button>

          <p className="text-xs text-center text-muted-foreground">
            New accounts are created by the administrator.
          </p>
        </>
      ) : (
        <>
          {mode === "verify" && (
            <button
              type="button"
              className="w-full text-sm text-primary hover:underline"
              disabled={busy}
              onClick={() => changeMode("reset")}
            >
              Request a new recovery code
            </button>
          )}

          <button
            type="button"
            className="w-full text-sm text-primary hover:underline"
            disabled={busy}
            onClick={() => changeMode("signIn")}
          >
            Back to Sign in
          </button>
        </>
      )}
    </form>
  );
}
