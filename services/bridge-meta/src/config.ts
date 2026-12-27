export interface MetaConfig {
  port: number;
  bindAddr: string;
  bridgeToken: string;
  logLevel: string;
  /** Use the in-process fake transport instead of the Meta Graph API. */
  mockBridges: boolean;
  eventRetryAttempts: number;
  eventConcurrency: number;
  eventQueueLimit: number;
  bodyLimitBytes: number;
  serverRequestTimeoutMs: number;
  eventRequestTimeoutMs: number;
  graphBaseUrl: string;
  graphApiVersion: string;
  /** Exact origins allowed for `event_url` and `internal_base_url`. */
  allowedOrigins: string[];
  /** Exact origins allowed for a per-account `graph_base_url`. */
  allowedGraphOrigins: string[];
  /** Optional instance-level Meta app secret (preferred over per-account). */
  metaAppSecret: string;
  /** Hostname suffixes allowed for downloading Meta attachments. */
  allowedMediaHosts: string[];
  graphRequestTimeoutMs: number;
  mediaDownloadTimeoutMs: number;
  maxMediaBytes: number;
  /**
   * How often an Instagram `user` session polls the direct inbox. The private
   * API has no push channel in this build, so this is the message latency.
   */
  instagramPollIntervalMs: number;
  /** Per-request timeout for the private Instagram API (login + inbox). */
  instagramRequestTimeoutMs: number;
  /** Debounce interval for pushing rotated Instagram session state to the server. */
  instagramSessionPersistIntervalMs: number;
  profileCacheTtlMs: number;
  resolveProfiles: boolean;
  /**
   * Directory for durable per-account bridge state (Instagram sync cursors and
   * reply contexts). Defaults to `.run`; an empty value disables file state
   * and keeps it in memory only.
   */
  stateDir: string;
}

export const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 3102;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`BRIDGE_PORT must be a valid TCP port, got: ${raw}`);
  }
  return parsed;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  switch (raw.trim().toLowerCase()) {
    case "1":
    case "true":
    case "yes":
    case "on":
      return true;
    case "0":
    case "false":
    case "no":
    case "off":
      return false;
    default:
      throw new Error(`expected a boolean, got: ${raw}`);
  }
}

function parseInteger(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(
      `${name} must be an integer between ${min} and ${max}, got: ${raw}`,
    );
  }
  return parsed;
}

function parseGraphVersion(raw: string | undefined): string {
  const value = raw?.trim();
  if (value === undefined || value === "") return "v23.0";
  if (!/^v\d+\.\d+$/.test(value)) {
    throw new Error(`GRAPH_API_VERSION must look like v23.0, got: ${value}`);
  }
  return value;
}

function parseOrigin(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    // Do not echo a potentially credential-bearing URL into startup logs.
    throw new Error(`${name} contains an invalid URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} entries must use http or https`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error(`${name} entries must not contain credentials`);
  }
  return url.origin;
}

function parseOriginList(
  name: string,
  raw: string | undefined,
  fallback: readonly string[],
): string[] {
  const source = raw?.trim() ?? "";
  const values =
    source === "" ? [...fallback] : source.split(",").map((value) => value.trim());
  const result: string[] = [];
  for (const value of values) {
    if (value === "") continue;
    const origin = parseOrigin(value, name);
    if (!result.includes(origin)) result.push(origin);
  }
  return result;
}

function parseHostList(
  name: string,
  raw: string | undefined,
  fallback: readonly string[],
): string[] {
  const source = raw?.trim() ?? "";
  const values =
    source === "" ? [...fallback] : source.split(",").map((value) => value.trim());
  const result: string[] = [];
  for (const value of values) {
    if (value === "") continue;
    const host = value.toLowerCase().replace(/^\.+/, "");
    if (
      host.length === 0 ||
      host.length > 253 ||
      !/^[a-z0-9.-]+$/.test(host)
    ) {
      throw new Error(`${name} contains an invalid hostname: ${value}`);
    }
    if (!result.includes(host)) result.push(host);
  }
  return result;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MetaConfig {
  return {
    port: parsePort(env["BRIDGE_PORT"]),
    bindAddr: env["BRIDGE_BIND_ADDR"] ?? "127.0.0.1",
    bridgeToken: env["BRIDGE_TOKEN"] ?? "",
    logLevel: env["LOG_LEVEL"] ?? env["BRIDGE_LOG_LEVEL"] ?? "info",
    mockBridges: parseBoolean(env["MOCK_BRIDGES"], false),
    eventRetryAttempts: parseInteger(
      "EVENT_RETRY_ATTEMPTS",
      env["EVENT_RETRY_ATTEMPTS"],
      5,
      0,
      10,
    ),
    eventConcurrency: parseInteger(
      "EVENT_CONCURRENCY",
      env["EVENT_CONCURRENCY"],
      1,
      1,
      32,
    ),
    eventQueueLimit: parseInteger(
      "EVENT_QUEUE_LIMIT",
      env["EVENT_QUEUE_LIMIT"],
      1000,
      1,
      100_000,
    ),
    bodyLimitBytes: DEFAULT_BODY_LIMIT_BYTES,
    serverRequestTimeoutMs: parseInteger(
      "SERVER_REQUEST_TIMEOUT_MS",
      env["SERVER_REQUEST_TIMEOUT_MS"],
      15_000,
      1_000,
      120_000,
    ),
    eventRequestTimeoutMs: parseInteger(
      "EVENT_REQUEST_TIMEOUT_MS",
      env["EVENT_REQUEST_TIMEOUT_MS"],
      10_000,
      1_000,
      120_000,
    ),
    graphBaseUrl:
      env["GRAPH_API_BASE"]?.trim().replace(/\/+$/, "") ??
      "https://graph.facebook.com",
    graphApiVersion: parseGraphVersion(env["GRAPH_API_VERSION"]),
    allowedOrigins: parseOriginList(
      "BRIDGE_ALLOWED_ORIGINS",
      env["BRIDGE_ALLOWED_ORIGINS"],
      [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "http://[::1]:8080",
        "http://server:8080",
      ],
    ),
    allowedGraphOrigins: parseOriginList(
      "GRAPH_API_ALLOWED_ORIGINS",
      env["GRAPH_API_ALLOWED_ORIGINS"],
      ["https://graph.facebook.com", "https://graph.instagram.com"],
    ),
    metaAppSecret: env["META_APP_SECRET"]?.trim() ?? "",
    allowedMediaHosts: parseHostList(
      "MEDIA_ALLOWED_HOSTS",
      env["MEDIA_ALLOWED_HOSTS"],
      ["fbsbx.com", "fbcdn.net", "cdninstagram.com"],
    ),
    graphRequestTimeoutMs: parseInteger(
      "GRAPH_REQUEST_TIMEOUT_MS",
      env["GRAPH_REQUEST_TIMEOUT_MS"],
      20_000,
      1_000,
      120_000,
    ),
    mediaDownloadTimeoutMs: parseInteger(
      "MEDIA_DOWNLOAD_TIMEOUT_MS",
      env["MEDIA_DOWNLOAD_TIMEOUT_MS"],
      30_000,
      1_000,
      120_000,
    ),
    maxMediaBytes: parseInteger(
      "MAX_MEDIA_BYTES",
      env["MAX_MEDIA_BYTES"],
      50 * 1024 * 1024,
      1024,
      250 * 1024 * 1024,
    ),
    instagramPollIntervalMs: parseInteger(
      "INSTAGRAM_POLL_INTERVAL_MS",
      env["INSTAGRAM_POLL_INTERVAL_MS"],
      5_000,
      2_000,
      60_000,
    ),
    instagramRequestTimeoutMs: parseInteger(
      "INSTAGRAM_REQUEST_TIMEOUT_MS",
      env["INSTAGRAM_REQUEST_TIMEOUT_MS"],
      15_000,
      1_000,
      120_000,
    ),
    instagramSessionPersistIntervalMs: parseInteger(
      "INSTAGRAM_SESSION_PERSIST_MS",
      env["INSTAGRAM_SESSION_PERSIST_MS"],
      30_000,
      1_000,
      300_000,
    ),
    profileCacheTtlMs: parseInteger(
      "PROFILE_CACHE_TTL_MS",
      env["PROFILE_CACHE_TTL_MS"],
      3_600_000,
      0,
      86_400_000,
    ),
    resolveProfiles: parseBoolean(env["RESOLVE_PROFILES"], true),
    stateDir: (env["BRIDGE_META_STATE_DIR"] ?? ".run").trim(),
  };
}
