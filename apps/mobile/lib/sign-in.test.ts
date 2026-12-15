import { describe, expect, it } from "vitest";
import { ApiError, VaultUnlockError } from "@ppipac/client-core";

import {
  SIGN_IN_STEPS,
  describeSignInFailure,
  isSignInError,
  signInError,
  signInErrorDetails,
  signInStepLabel,
  signInStepProgress,
} from "./sign-in";

const NOW = Date.parse("2026-12-15T14:03:22.000Z");
const STAMP = "2026-12-15 14:03Z";

function apiError(status: number, code: string, message: string): ApiError {
  return new ApiError(status, code, message);
}

describe("sign-in steps", () => {
  it("names the steps in the order signIn awaits them", () => {
    expect(SIGN_IN_STEPS).toEqual([
      "signing_in",
      "opening_vault",
      "unlocking_server",
    ]);
    expect(SIGN_IN_STEPS.map(signInStepLabel)).toEqual([
      "Signing in…",
      "Opening your vault…",
      "Unlocking on the server…",
    ]);
  });

  it("only moves forward and never claims 100% while a step runs", () => {
    const values = SIGN_IN_STEPS.map(signInStepProgress);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(new Set(values).size).toBe(values.length);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(signInStepProgress(null)).toBe(0);
    expect(signInStepLabel(null)).toBe("Signing in…");
  });
});

describe("describeSignInFailure on the server unlock", () => {
  it("keeps the rate limiter's sentence and its status", () => {
    const failure = describeSignInFailure(
      apiError(
        429,
        "too_many_requests",
        "too many unlock attempts; try again in a minute",
      ),
      "server",
      NOW,
    );
    expect(failure.message).toBe(
      "Could not unlock the vault: too many unlock attempts; try again in a minute (HTTP 429).",
    );
    expect(failure.details).toBe(
      `HTTP 429 · too_many_requests · too many unlock attempts; try again in a minute · ${STAMP}`,
    );
  });

  it("says wrong PIN instead of hiding a 401", () => {
    const failure = describeSignInFailure(
      apiError(401, "unauthorized", "wrong PIN"),
      "server",
      NOW,
    );
    expect(failure.message).toBe(
      "Could not unlock the vault: wrong PIN (HTTP 401).",
    );
    expect(failure.details).toBe(
      `HTTP 401 · unauthorized · wrong PIN · ${STAMP}`,
    );
  });

  it("does not repeat a period the server already sent", () => {
    const failure = describeSignInFailure(
      apiError(429, "too_many_requests", "Slow down."),
      "server",
      NOW,
    );
    expect(failure.message).toBe(
      "Could not unlock the vault: Slow down (HTTP 429).",
    );
  });

  it("keeps a 500 generic instead of echoing server internals", () => {
    const failure = describeSignInFailure(
      apiError(500, "internal_error", "internal server error"),
      "server",
      NOW,
    );
    expect(failure.message).toContain("HTTP 500");
    expect(failure.message).toContain("server owner");
    expect(failure.message).not.toContain("internal server error");
    expect(failure.details).toBe(
      `HTTP 500 · internal_error · internal server error · ${STAMP}`,
    );
  });

  it("calls a transport failure offline instead of pretending the key was rejected", () => {
    const failure = describeSignInFailure(
      apiError(0, "network_error", "Could not reach the ppipac server."),
      "server",
      NOW,
    );
    expect(failure.message).toBe(
      "You're offline. Unlocking needs a connection.",
    );
    expect(failure.details).toBe(`network_error · ${STAMP}`);
  });

  it("falls back to a friendly line for a non-API error", () => {
    const failure = describeSignInFailure(
      new Error("boom at Object.<anonymous> (auth.tsx:418)"),
      "server",
      NOW,
    );
    expect(failure.message).toBe("Could not unlock the vault. Try again.");
    expect(failure.details).toBe(`unlock · ${STAMP}`);
    expect(failure.details).not.toContain("boom");
  });
});

describe("describeSignInFailure opening the vault", () => {
  it("tells a wrong secret apart from an unreadable vault", () => {
    const wrong = describeSignInFailure(
      new VaultUnlockError("wrong_pin"),
      "vault",
      NOW,
    );
    expect(wrong.message).toContain("does not open the vault");
    // The password path never asks for a PIN, so the hint must not either.
    expect(wrong.message).toContain("Check the password");
    expect(wrong.message).not.toContain("vault PIN");
    expect(wrong.details).toBe(`vault · wrong_pin · ${STAMP}`);

    const broken = describeSignInFailure(
      new VaultUnlockError("invalid_vault", "Unsupported KDF"),
      "vault",
      NOW,
    );
    expect(broken.message).toContain("could not be opened");
    expect(broken.details).toBe(`vault · invalid_vault · ${STAMP}`);
  });

  it("does not leak a stack trace for an unexpected error", () => {
    const failure = describeSignInFailure(new RangeError("out of memory"), "vault", NOW);
    expect(failure.message).toBe(
      "Signed in, but the vault did not open on this device.",
    );
    expect(failure.details).toBe(`vault · unexpected error · ${STAMP}`);
    expect(failure.details).not.toContain("RangeError");
  });
});

describe("SignInError", () => {
  it("carries the technical line through the auth boundary", () => {
    const error = signInError(
      apiError(429, "too_many_requests", "too many unlock attempts"),
      "server",
      NOW,
    );
    expect(error).toBeInstanceOf(Error);
    expect(isSignInError(error)).toBe(true);
    expect(error.details).toBe(
      `HTTP 429 · too_many_requests · too many unlock attempts · ${STAMP}`,
    );
    expect(signInErrorDetails(error)).toBe(error.details);
  });

  it("computes details for a raw API error from the login call", () => {
    expect(
      signInErrorDetails(apiError(401, "unauthorized", "wrong password"), NOW),
    ).toBe(`HTTP 401 · unauthorized · wrong password · ${STAMP}`);
    // The login screen shows a translated line for 401/409, so the server's
    // own text has to survive in Details.
    expect(
      signInErrorDetails(
        apiError(409, "account_unavailable", "This account is unavailable."),
        NOW,
      ),
    ).toBe(
      `HTTP 409 · account_unavailable · This account is unavailable · ${STAMP}`,
    );
    expect(signInErrorDetails(new Error("no status"), NOW)).toBeNull();
  });
});
