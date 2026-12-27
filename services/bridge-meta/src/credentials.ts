import type { MetaConfig } from "./config.js";
import { BadRequestError } from "./errors.js";
import {
  hasWebSession,
  readWebSession,
} from "./instagram-user/web-session.js";
import type { MetaCredentials } from "./types.js";
import {
  assertAllowedOrigin,
  optionalBoolean,
  optionalHttpUrl,
  optionalString,
  optionalUuid,
  requireRecord,
  requireString,
} from "./validation.js";

const GRAPH_VERSION_RE = /^v\d+\.\d+$/;
const SESSION_MAX_CHARS = 256 * 1024;

/**
 * Monotonic server-side generation of an account's stored credentials. Older
 * blobs and non-Instagram sources omit it and are treated as version 0.
 */
function optionalCredentialsVersion(record: Record<string, unknown>): number {
  const raw = record["credentials_version"];
  if (raw === undefined || raw === null) return 0;
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    !Number.isSafeInteger(raw)
  ) {
    throw new BadRequestError(
      "credentials_version must be a non-negative integer",
    );
  }
  return raw;
}

export function credentialMode(record: Record<string, unknown>): "bot" | "user" {
  const raw = record["mode"];
  if (raw === undefined || raw === null || raw === "") return "bot";
  if (raw === "bot") return "bot";
  if (raw === "user") return "user";
  throw new BadRequestError("mode must be `bot` or `user`");
}

/**
 * Parse the plaintext credentials blob passed over loopback at start. The
 * bridge never writes these values to disk or logs.
 *
 * `user` mode signs in as the person's own Instagram account through the
 * private mobile API, so it carries a username/password (and, after the first
 * successful login, the serialized session) instead of Graph tokens.
 */
export function parseCredentials(
  value: unknown,
  config: MetaConfig,
): MetaCredentials {
  const record = requireRecord(value);
  const mode = credentialMode(record);

  if (mode === "user") {
    const password = optionalString(record, "password", 512);
    const session = optionalString(record, "session", SESSION_MAX_CHARS);
    const credentialsVersion = optionalCredentialsVersion(record);
    // A browser sign-in hands over cookies instead of a password; the login
    // manager verifies them and replaces them with the serialized session.
    const webSession = hasWebSession(record) ? readWebSession(record) : null;
    const rawUsername = optionalString(record, "username", 128);
    const username = rawUsername === null ? "" : rawUsername.trim();
    // A browser session already identifies the account: the login manager
    // resolves the handle from `currentUser()`. Every other path still needs
    // the username to label and drive the account.
    if (username === "" && webSession === null) {
      throw new BadRequestError("username is required");
    }
    if (password === null && session === null && webSession === null) {
      throw new BadRequestError(
        "Instagram needs a password for the first sign-in, an existing session, or a browser session",
      );
    }
    return {
      user_id: optionalUuid(record["user_id"], "credentials.user_id"),
      mode,
      username: username === "" ? null : username,
      password,
      session,
      credentials_version: credentialsVersion,
      app_id: optionalString(record, "app_id", 128),
      app_secret: "",
      verify_token: "",
      page_id: null,
      page_access_token: null,
      ig_user_id: optionalString(record, "ig_user_id", 128),
      access_token: null,
      graph_api_version: null,
      graph_base_url: null,
      display_name: optionalString(record, "display_name", 256),
      resolve_profiles: false,
    };
  }

  const appSecret =
    optionalString(record, "app_secret", 512) || config.metaAppSecret;
  if (appSecret === "") {
    throw new BadRequestError(
      "app_secret is required (or set META_APP_SECRET on the bridge)",
    );
  }
  const verifyToken = requireString(record, "verify_token", 512);
  const graphVersion = optionalString(record, "graph_api_version", 32);
  if (graphVersion !== null && !GRAPH_VERSION_RE.test(graphVersion)) {
    throw new BadRequestError(
      "graph_api_version must look like v23.0",
    );
  }
  const graphBaseUrl = optionalHttpUrl(record, "graph_base_url");
  if (graphBaseUrl !== null) {
    assertAllowedOrigin(
      graphBaseUrl,
      config.allowedGraphOrigins,
      "graph_base_url",
    );
  }

  return {
    user_id: optionalUuid(record["user_id"], "credentials.user_id"),
    mode,
    username: null,
    password: null,
    session: null,
    credentials_version: 0,
    app_id: optionalString(record, "app_id", 128),
    app_secret: appSecret,
    verify_token: verifyToken,
    page_id: optionalString(record, "page_id", 128),
    page_access_token: optionalString(record, "page_access_token", 4096),
    ig_user_id: optionalString(record, "ig_user_id", 128),
    access_token: optionalString(record, "access_token", 4096),
    graph_api_version: graphVersion,
    graph_base_url: graphBaseUrl,
    display_name: optionalString(record, "display_name", 256),
    resolve_profiles: optionalBoolean(
      record,
      "resolve_profiles",
      config.resolveProfiles,
    ),
  };
}

/**
 * Per-account token used for sending, profile reads, and media upload.
 * Facebook prefers the Page token; Instagram prefers the user/page token.
 */
export function credentialsToken(
  credentials: MetaCredentials,
  source: "facebook" | "instagram",
): string {
  if (source === "facebook") {
    return (
      credentials.page_access_token ?? credentials.access_token ?? ""
    );
  }
  return credentials.access_token ?? credentials.page_access_token ?? "";
}
