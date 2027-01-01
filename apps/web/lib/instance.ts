import type { InstanceResponse, UserRole } from "@ppipac/contracts";

import { PIN_MIN_LENGTH } from "@/lib/crypto";
import {
  ENCRYPTED_STORAGE_REQUIRED_MESSAGE,
  isPlainStorageCode,
} from "@/lib/storage-mode";

export type { InstanceResponse, UserRole } from "@ppipac/contracts";

/**
 * Instance and setup helpers. The wire types come from `@ppipac/contracts`;
 * these functions hold the client-side gates and validation only.
 */

/** The server skips the role on older sessions, so this stays defensive. */
export function userRole(user: object | null | undefined): UserRole | null {
  if (!user) return null;
  const role = (user as { role?: unknown }).role;
  return role === "owner" || role === "user" ? role : null;
}

export function isOwner(user: object | null | undefined): boolean {
  return userRole(user) === "owner";
}

/* ------------------------------------------------------------------------- */
/* Registration gate                                                         */
/* ------------------------------------------------------------------------- */

export type RegistrationGate =
  | "open"
  | "closed"
  | "setup_required"
  | "unknown";

export const REGISTRATION_CLOSED_MESSAGE =
  "Registration is closed. Ask the owner to raise or remove the user limit.";

/**
 * One gate for every page. A missing instance (server unreachable) is
 * `unknown`: the forms stay usable and report the real error on submit.
 */
export function registrationGate(
  instance: InstanceResponse | null | undefined,
): RegistrationGate {
  if (!instance) return "unknown";
  if (!instance.setup_complete) return "setup_required";
  if (instance.registration_open === false) return "closed";
  if (
    typeof instance.max_users === "number" &&
    instance.max_users > 0 &&
    typeof instance.user_count === "number" &&
    instance.user_count >= instance.max_users
  ) {
    return "closed";
  }
  return "open";
}

/* ------------------------------------------------------------------------- */
/* Public domain                                                             */
/* ------------------------------------------------------------------------- */

export type PublicUrlCheck =
  | { ok: true; url: string }
  | { ok: false; message: string };

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Normalise the address people use to reach this server. A bare host defaults
 * to https. Credentials, queries, and fragments are rejected because this value
 * is reused for pairing and links, not as a general URL field.
 */
export function normalizePublicUrl(raw: string): PublicUrlCheck {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: "Enter the address people use to reach this server.",
    };
  }

  const candidate = SCHEME_PATTERN.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      message: "Use a full address such as https://chat.example.com.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      message: "The public address must start with http:// or https://.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      message: "Do not put a username or password in the address.",
    };
  }
  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      message: "Use the bare address, without a query or fragment.",
    };
  }

  const host = parsed.hostname;
  if (!host) {
    return {
      ok: false,
      message: "Use a full address such as https://chat.example.com.",
    };
  }

  const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const isIpv6 = host.startsWith("[");
  if (!host.includes(".") && host !== "localhost" && !isIpv4 && !isIpv6) {
    return {
      ok: false,
      message:
        "Use a full domain, such as chat.example.com, or localhost for a local server.",
    };
  }

  const path = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${parsed.protocol}//${parsed.host}${path}` };
}

/* ------------------------------------------------------------------------- */
/* User limit                                                                */
/* ------------------------------------------------------------------------- */

/** Account cap value meaning "unlimited". Mirrors the server wire format. */
export const MAX_USERS_UNLIMITED = 0;
/** Largest cap the server accepts (Rust `u32::MAX`). */
export const MAX_USERS_MAX = 4_294_967_295;

export type MaxUsersCheck =
  | { ok: true; value: number }
  | { ok: false; message: string };

/**
 * Parse an optional account cap. Empty input or `0` means unlimited; any
 * positive whole number up to the server's `u32` range is an explicit cap.
 */
export function parseMaxUsers(value: string | number): MaxUsersCheck {
  const text = typeof value === "number" ? String(value) : value.trim();
  if (text === "") return { ok: true, value: MAX_USERS_UNLIMITED };
  if (!/^\d+$/.test(text)) {
    return {
      ok: false,
      message: "Use a whole number of accounts, or leave empty for no limit.",
    };
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed > MAX_USERS_MAX) {
    return {
      ok: false,
      message: "Use a whole number of accounts, or leave empty for no limit.",
    };
  }
  return { ok: true, value: parsed };
}

/* ------------------------------------------------------------------------- */
/* Shared account rules                                                      */
/* ------------------------------------------------------------------------- */

export const USERNAME_PATTERN = /^(?!\.)[A-Za-z0-9._-]+$/;

export function validateUsername(raw: string): string | null {
  const name = raw.trim();
  if (name.length < 3 || name.length > 64) {
    return "Use a username between 3 and 64 characters.";
  }
  if (!USERNAME_PATTERN.test(name)) {
    return "Use letters, numbers, dots, dashes, or underscores. Do not start with a dot.";
  }
  return null;
}

/* ------------------------------------------------------------------------- */
/* Setup form                                                               */
/* ------------------------------------------------------------------------- */

export type SetupField =
  | "publicUrl"
  | "maxUsers"
  | "username"
  | "password"
  | "passwordConfirm"
  | "pin"
  | "pinConfirm";

export interface SetupFormError {
  field: SetupField;
  message: string;
}

export interface SetupFormInput {
  publicUrl: string;
  maxUsers: string | number;
  username: string;
  password: string;
  passwordConfirm: string;
  pin?: string;
  pinConfirm?: string;
}

/**
 * The first error for the setup form, in the order the fields appear. The page
 * uses the field name to put the message inline and move focus.
 */
export function validateSetupForm(input: SetupFormInput): SetupFormError | null {
  const domain = normalizePublicUrl(input.publicUrl);
  if (!domain.ok) return { field: "publicUrl", message: domain.message };

  const limit = parseMaxUsers(input.maxUsers);
  if (!limit.ok) return { field: "maxUsers", message: limit.message };

  const username = validateUsername(input.username);
  if (username) return { field: "username", message: username };

  if (input.password.length < 8) {
    return {
      field: "password",
      message: "Use a password of at least 8 characters.",
    };
  }
  if (input.password !== input.passwordConfirm) {
    return { field: "passwordConfirm", message: "The passwords do not match." };
  }

  // A PIN is optional: by default the account password wraps the vault.
  if (input.pin) {
    const pin = input.pin;
    if (pin.length < PIN_MIN_LENGTH) {
      return {
        field: "pin",
        message: `Use a vault PIN of at least ${PIN_MIN_LENGTH} characters.`,
      };
    }
    if (pin !== input.pinConfirm) {
      return { field: "pinConfirm", message: "The vault PINs do not match." };
    }
  }

  return null;
}

export interface SetupSubmitState {
  pending: boolean;
  publicUrl: string;
  /** Optional; empty or 0 means unlimited and must not block submit. */
  maxUsers?: string | number;
  username: string;
  password: string;
  passwordConfirm: string;
}

/** Whether the setup button should be clickable. */
export function canSubmitSetup(state: SetupSubmitState): boolean {
  return (
    !state.pending &&
    Boolean(state.publicUrl.trim()) &&
    Boolean(state.username.trim()) &&
    Boolean(state.password) &&
    Boolean(state.passwordConfirm)
  );
}

/** Message for a failed setup submit, including the expected 409 race. */
export function setupErrorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    ("status" in error || "code" in error)
  ) {
    const status = (error as { status?: unknown }).status;
    const code = (error as { code?: unknown }).code;
    if (isPlainStorageCode(code)) {
      return ENCRYPTED_STORAGE_REQUIRED_MESSAGE;
    }
    if (status === 409 || code === "conflict") {
      return "This server is already set up. Sign in with the owner account instead.";
    }
  }
  if (error instanceof Error) return error.message;
  return "The server could not be set up. Try again.";
}
