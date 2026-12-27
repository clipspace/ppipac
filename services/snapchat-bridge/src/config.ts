export interface SnapchatBridgeConfig {
  port: number;
  bindAddr: string;
  bridgeToken: string;
  logLevel: string;
  mockBridges: boolean;
  eventRetryAttempts: number;
  eventConcurrency: number;
  eventQueueLimit: number;
  bodyLimitBytes: number;
  serverRequestTimeoutMs: number;
  eventRequestTimeoutMs: number;
  eventMaxBytes: number;
  maxMediaBytes: number;
  allowedOrigins: string[];
  allowLoopbackServerUrls: boolean;
  /** How often the store observer reads new messages from the page. */
  snapchatPollIntervalMs: number;
  /** Minimum gap between two outbound sends (rate-limit protection). */
  snapchatSendMinIntervalMs: number;
  /** Maximum number of queued outbound sends before rejecting with 429. */
  snapchatSendQueueLimit: number;
  /** Time allowed for the web app shell and store to become ready. */
  snapchatStartTimeoutMs: number;
  /** Per-evaluate timeout for page-context helpers. */
  snapchatHelperTimeoutMs: number;
  /** Navigation timeout for web.snapchat.com. */
  snapchatNavigationTimeoutMs: number;
  /** Browser launch timeout (kept inside the server login-verify budget). */
  snapchatLaunchTimeoutMs: number;
  /** Delay before posting the local "sent" receipt after a send response. */
  snapchatSentReceiptDelayMs: number;
  /** Store-correlation wait after sendTextMessage/sendMediaMessage resolves. */
  snapchatSendCorrelationTimeoutMs: number;
  /** Bounded retries for transient inbound media uploads to the server. */
  snapchatMediaUploadRetries: number;
  snapchatMediaUploadRetryDelayMs: number;
  /** Concurrent login/verify browser verifications across accounts. */
  snapchatMaxConcurrentLogins: number;
  /** Optional fallback event URL when start omits event_url. */
  defaultEventUrl: string;
  /** Optional fallback server base URL when start omits internal_base_url. */
  defaultInternalBaseUrl: string;
  /** Optional explicit Chromium binary (server deploys with a pinned build). */
  chromiumExecutablePath: string;
}

export const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function parsePort(env: NodeJS.ProcessEnv): number {
  const raw =
    env["BRIDGE_SNAPCHAT_PORT"] ?? env["BRIDGE_PORT"] ?? env["PORT"] ?? "";
  if (raw.trim() === "") return 18103;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`BRIDGE_SNAPCHAT_PORT must be a valid TCP port, got: ${raw}`);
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

function parseOrigins(env: NodeJS.ProcessEnv): string[] {
  const values: string[] = [];
  for (const key of [
    "BRIDGE_ALLOWED_ORIGINS",
    "SERVER_INTERNAL_URL",
    "BRIDGE_INTERNAL_BASE_URL",
    "INTERNAL_URL",
  ]) {
    const raw = env[key];
    if (raw === undefined) continue;
    for (const entry of raw.split(",")) {
      const value = entry.trim();
      if (value !== "") values.push(value);
    }
  }
  return values;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SnapchatBridgeConfig {
  return {
    port: parsePort(env),
    bindAddr: env["BRIDGE_BIND_ADDR"] ?? "127.0.0.1",
    // Scoped token first; BRIDGE_TOKEN is accepted for single-bridge dev setups.
    bridgeToken: env["BRIDGE_TOKEN_SNAPCHAT"] ?? env["BRIDGE_TOKEN"] ?? "",
    logLevel: env["BRIDGE_LOG_LEVEL"] ?? env["LOG_LEVEL"] ?? "info",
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
    eventMaxBytes: parseInteger(
      "EVENT_MAX_BYTES",
      env["EVENT_MAX_BYTES"],
      1_048_576,
      1_024,
      16 * 1024 * 1024,
    ),
    maxMediaBytes: parseInteger(
      "MAX_MEDIA_BYTES",
      env["MAX_MEDIA_BYTES"] ?? env["MEDIA_MAX_BYTES"],
      DEFAULT_MAX_MEDIA_BYTES,
      1_024,
      250 * 1024 * 1024,
    ),
    allowedOrigins: (() => {
      const values = parseOrigins(env);
      return values.length > 0
        ? values
        : [
            "http://127.0.0.1:8080",
            "http://localhost:8080",
            "http://[::1]:8080",
            "http://server:8080",
          ];
    })(),
    allowLoopbackServerUrls: parseBoolean(
      env["BRIDGE_ALLOW_LOOPBACK_SERVER_URLS"],
      true,
    ),
    snapchatPollIntervalMs: parseInteger(
      "SNAPCHAT_POLL_INTERVAL_MS",
      env["SNAPCHAT_POLL_INTERVAL_MS"],
      1_500,
      250,
      60_000,
    ),
    snapchatSendMinIntervalMs: parseInteger(
      "SNAPCHAT_SEND_MIN_INTERVAL_MS",
      env["SNAPCHAT_SEND_MIN_INTERVAL_MS"],
      1_000,
      0,
      60_000,
    ),
    snapchatSendQueueLimit: parseInteger(
      "SNAPCHAT_SEND_QUEUE_LIMIT",
      env["SNAPCHAT_SEND_QUEUE_LIMIT"],
      32,
      1,
      1_000,
    ),
    // Worst-case login/verify = launch + navigation + identity wait = 24 s,
    // leaving room inside the server's 30 s BRIDGE_LOGIN_TIMEOUT.
    snapchatStartTimeoutMs: parseInteger(
      "SNAPCHAT_START_TIMEOUT_MS",
      env["SNAPCHAT_START_TIMEOUT_MS"],
      8_000,
      2_000,
      15_000,
    ),
    snapchatHelperTimeoutMs: parseInteger(
      "SNAPCHAT_HELPER_TIMEOUT_MS",
      env["SNAPCHAT_HELPER_TIMEOUT_MS"],
      8_000,
      1_000,
      120_000,
    ),
    snapchatNavigationTimeoutMs: parseInteger(
      "SNAPCHAT_NAVIGATION_TIMEOUT_MS",
      env["SNAPCHAT_NAVIGATION_TIMEOUT_MS"],
      8_000,
      2_000,
      15_000,
    ),
    snapchatLaunchTimeoutMs: parseInteger(
      "SNAPCHAT_LAUNCH_TIMEOUT_MS",
      env["SNAPCHAT_LAUNCH_TIMEOUT_MS"],
      8_000,
      2_000,
      15_000,
    ),
    snapchatSentReceiptDelayMs: parseInteger(
      "SNAPCHAT_SENT_RECEIPT_DELAY_MS",
      env["SNAPCHAT_SENT_RECEIPT_DELAY_MS"],
      300,
      0,
      5_000,
    ),
    snapchatSendCorrelationTimeoutMs: parseInteger(
      "SNAPCHAT_SEND_CORRELATION_TIMEOUT_MS",
      env["SNAPCHAT_SEND_CORRELATION_TIMEOUT_MS"],
      1_500,
      0,
      5_000,
    ),
    snapchatMediaUploadRetries: parseInteger(
      "SNAPCHAT_MEDIA_UPLOAD_RETRIES",
      env["SNAPCHAT_MEDIA_UPLOAD_RETRIES"],
      2,
      0,
      5,
    ),
    snapchatMediaUploadRetryDelayMs: parseInteger(
      "SNAPCHAT_MEDIA_UPLOAD_RETRY_DELAY_MS",
      env["SNAPCHAT_MEDIA_UPLOAD_RETRY_DELAY_MS"],
      250,
      0,
      5_000,
    ),
    snapchatMaxConcurrentLogins: parseInteger(
      "SNAPCHAT_MAX_CONCURRENT_LOGINS",
      env["SNAPCHAT_MAX_CONCURRENT_LOGINS"],
      2,
      1,
      8,
    ),
    defaultEventUrl:
      env["BRIDGE_EVENT_URL"]?.trim() ?? env["EVENT_URL"]?.trim() ?? "",
    defaultInternalBaseUrl:
      env["BRIDGE_INTERNAL_BASE_URL"]?.trim() ??
      env["INTERNAL_URL"]?.trim() ??
      "",
    chromiumExecutablePath:
      env["SNAPCHAT_CHROMIUM_EXECUTABLE_PATH"]?.trim() ?? "",
  };
}
