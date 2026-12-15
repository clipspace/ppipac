/**
 * Sign-in progress and failure copy.
 *
 * Kept free of React and React Native so the step list and the error mapping
 * can be tested in Node. `lib/auth.tsx` walks the steps and throws the mapped
 * error; the login screen only renders what comes out of here.
 */

import { VaultUnlockError, isApiError } from "@ppipac/client-core";

import { offlineCopy } from "./offline";
// The same UTC stamp the update screen uses, so a screenshot reads the same
// everywhere instead of depending on the device locale.
import { formatStamp } from "./update-diagnostics";

/** Where a failed sign-in happened: unwrapping the vault or asking the server. */
export type SignInFailureStage = "vault" | "server";

/**
 * The steps a password sign-in actually waits on, in the order `signIn`
 * awaits them. A plain account skips the vault steps; a PIN-wrapped vault
 * skips the server unlock, which happens on the unlock screen instead.
 */
export type SignInStep = "signing_in" | "opening_vault" | "unlocking_server";

export const SIGN_IN_STEPS: readonly SignInStep[] = [
  "signing_in",
  "opening_vault",
  "unlocking_server",
] as const;

const STEP_LABELS: Record<SignInStep, string> = {
  signing_in: "Signing in…",
  opening_vault: "Opening your vault…",
  unlocking_server: "Unlocking on the server…",
};

export function signInStepLabel(step: SignInStep | null): string {
  return step ? STEP_LABELS[step] : STEP_LABELS.signing_in;
}

/**
 * 0..1 for a thin progress bar. Reaching the last step is not completion, so
 * the bar never claims 100% while work is still running.
 */
export function signInStepProgress(step: SignInStep | null): number {
  if (!step) return 0;
  const index = SIGN_IN_STEPS.indexOf(step);
  if (index < 0) return 0;
  return (index + 1) / (SIGN_IN_STEPS.length + 1);
}

export interface SignInFailure {
  /** One sentence a person can act on. */
  message: string;
  /** Technical line for the expandable details, never a stack trace. */
  details: string | null;
}

/** The error `signIn` throws: a readable message plus its technical line. */
export class SignInError extends Error {
  readonly details: string | null;

  constructor(message: string, details: string | null) {
    super(message);
    this.name = "SignInError";
    this.details = details;
  }
}

export function isSignInError(value: unknown): value is SignInError {
  return value instanceof SignInError;
}

function apiDetails(
  error: { status: number; code: string; message?: string },
  at: number,
): string {
  const stamp = formatStamp(at);
  // "HTTP 0" would be nonsense: status 0 is the client's own transport code.
  const head =
    error.status === 0
      ? error.code
      : `HTTP ${error.status} · ${error.code}`;
  // A login 401/409 is shown as a translated line, so the server's own text
  // has to survive here or it is lost entirely.
  const server =
    error.status === 0 ? "" : trimPeriod(error.message ?? "");
  return server ? `${head} · ${server} · ${stamp}` : `${head} · ${stamp}`;
}

function trimPeriod(message: string): string {
  return message.trim().replace(/\.$/, "");
}

function vaultFailure(error: unknown, at: number): SignInFailure {
  if (error instanceof VaultUnlockError) {
    const details = `vault · ${error.code} · ${formatStamp(at)}`;
    if (error.code === "wrong_pin" || error.code === "verifier_mismatch") {
      return {
        message:
          "Signed in, but this password does not open the vault. Check the password, or ask the server owner.",
        details,
      };
    }
    return {
      message:
        "Signed in, but the vault could not be opened on this device. Ask the server owner to check it.",
      details,
    };
  }
  return {
    message: "Signed in, but the vault did not open on this device.",
    details: `vault · unexpected error · ${formatStamp(at)}`,
  };
}

function serverFailure(error: unknown, at: number): SignInFailure {
  if (isApiError(error)) {
    const details = apiDetails(error, at);
    if (error.status === 0) {
      return { message: offlineCopy("unlock"), details };
    }
    if (error.status >= 500) {
      return {
        message: `The server could not unlock the vault (HTTP ${error.status}). Try again; if it keeps failing, tell the server owner.`,
        details,
      };
    }
    const reason = error.message
      ? trimPeriod(error.message)
      : "the server refused the unlock";
    return {
      message: `Could not unlock the vault: ${reason} (HTTP ${error.status}).`,
      details,
    };
  }
  return {
    message: "Could not unlock the vault. Try again.",
    details: `unlock · ${formatStamp(at)}`,
  };
}

export function describeSignInFailure(
  error: unknown,
  stage: SignInFailureStage,
  at: number = Date.now(),
): SignInFailure {
  return stage === "vault" ? vaultFailure(error, at) : serverFailure(error, at);
}

/** Map a caught error to the one `signIn` rethrows. */
export function signInError(
  error: unknown,
  stage: SignInFailureStage,
  at: number = Date.now(),
): SignInError {
  const failure = describeSignInFailure(error, stage, at);
  return new SignInError(failure.message, failure.details);
}

/**
 * The line behind "Details" on the login screen. Works for the wrapped
 * `SignInError` as well as an `ApiError` straight from `api.login`, and is
 * null when there is nothing technical worth naming.
 */
export function signInErrorDetails(
  error: unknown,
  at: number = Date.now(),
): string | null {
  if (isSignInError(error)) return error.details;
  if (isApiError(error)) return apiDetails(error, at);
  if (error instanceof VaultUnlockError) {
    return `vault · ${error.code} · ${formatStamp(at)}`;
  }
  return null;
}
