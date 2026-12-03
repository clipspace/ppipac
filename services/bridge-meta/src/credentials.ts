import type { MetaConfig } from "./config.js";
import { BadRequestError } from "./errors.js";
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

/**
 * Parse the plaintext credentials blob passed over loopback at start. The
 * bridge never writes these values to disk or logs.
 */
export function parseCredentials(
  value: unknown,
  config: MetaConfig,
): MetaCredentials {
  const record = requireRecord(value);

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
