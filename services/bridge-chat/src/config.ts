export interface BridgeConfig {
  port: number;
  bindAddr: string;
  bridgeToken: string;
  logLevel: string;
  /** Use deterministic in-process adapters for every source. */
  mockBridges: boolean;
  eventRetryAttempts: number;
  eventConcurrency: number;
  eventQueueLimit: number;
  eventRequestTimeoutMs: number;
  serverRequestTimeoutMs: number;
  bodyLimitBytes: number;
  /** Discord gateway intents bitmask when credentials do not override it. */
  discordIntents: number;
  /** Telegram getUpdates long-poll timeout in seconds. */
  telegramPollTimeoutSec: number;
  /** Matrix /sync long-poll timeout in milliseconds. */
  matrixSyncTimeoutMs: number;
  /** Explicit server origins allowed to receive the bridge token. */
  allowedServerOrigins: string[];
  /** Allow literal loopback event/media URLs on any port. */
  allowLoopbackServerUrls: boolean;
  /** Maximum serialized event envelope size. */
  eventMaxBytes: number;
  /** Maximum bytes accepted for one inbound/outbound media file. */
  mediaMaxBytes: number;
}

export const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

function parseOrigins(env: NodeJS.ProcessEnv): string[] {
  const values: string[] = [];
  for (const key of ["BRIDGE_ALLOWED_ORIGINS", "SERVER_INTERNAL_URL", "INTERNAL_URL"]) {
    const raw = env[key];
    if (raw === undefined) continue;
    for (const entry of raw.split(",")) {
      const value = entry.trim();
      if (value !== "") values.push(value);
    }
  }
  return values;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 3101;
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
    throw new Error(`${name} must be an integer between ${min} and ${max}, got: ${raw}`);
  }
  return parsed;
}

/**
 * Discord intents used by default: GUILDS, GUILD_MESSAGES,
 * GUILD_MESSAGE_REACTIONS, GUILD_MESSAGE_TYPING, DIRECT_MESSAGES,
 * DIRECT_MESSAGE_REACTIONS, DIRECT_MESSAGE_TYPING, MESSAGE_CONTENT.
 * GUILD_PRESENCES is privileged and must be enabled per-account.
 */
export const DEFAULT_DISCORD_INTENTS =
  (1 << 0) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  return {
    port: parsePort(env["BRIDGE_PORT"]),
    bindAddr: env["BRIDGE_BIND_ADDR"] ?? "127.0.0.1",
    bridgeToken: env["BRIDGE_TOKEN"] ?? "",
    logLevel: env["BRIDGE_LOG_LEVEL"] ?? env["LOG_LEVEL"] ?? "info",
    mockBridges: parseBoolean(env["MOCK_BRIDGES"], false),
    eventRetryAttempts: parseInteger(
      "EVENT_RETRY_ATTEMPTS",
      env["EVENT_RETRY_ATTEMPTS"],
      5,
      0,
      10,
    ),
    eventConcurrency: parseInteger("EVENT_CONCURRENCY", env["EVENT_CONCURRENCY"], 4, 1, 32),
    eventQueueLimit: parseInteger("EVENT_QUEUE_LIMIT", env["EVENT_QUEUE_LIMIT"], 1000, 1, 100_000),
    eventRequestTimeoutMs: parseInteger(
      "EVENT_REQUEST_TIMEOUT_MS",
      env["EVENT_REQUEST_TIMEOUT_MS"],
      10_000,
      1_000,
      120_000,
    ),
    serverRequestTimeoutMs: parseInteger(
      "SERVER_REQUEST_TIMEOUT_MS",
      env["SERVER_REQUEST_TIMEOUT_MS"],
      15_000,
      1_000,
      120_000,
    ),
    bodyLimitBytes: DEFAULT_BODY_LIMIT_BYTES,
    discordIntents: parseInteger(
      "DISCORD_INTENTS",
      env["DISCORD_INTENTS"],
      DEFAULT_DISCORD_INTENTS,
      0,
      4_294_967_295,
    ),
    telegramPollTimeoutSec: parseInteger(
      "TELEGRAM_POLL_TIMEOUT_SEC",
      env["TELEGRAM_POLL_TIMEOUT_SEC"],
      30,
      1,
      50,
    ),
    matrixSyncTimeoutMs: parseInteger(
      "MATRIX_SYNC_TIMEOUT_MS",
      env["MATRIX_SYNC_TIMEOUT_MS"],
      30_000,
      1_000,
      120_000,
    ),
    allowedServerOrigins: parseOrigins(env),
    allowLoopbackServerUrls: parseBoolean(env["BRIDGE_ALLOW_LOOPBACK_SERVER_URLS"], true),
    eventMaxBytes: parseInteger(
      "EVENT_MAX_BYTES",
      env["EVENT_MAX_BYTES"],
      1_048_576,
      4_096,
      16_777_216,
    ),
    mediaMaxBytes: parseInteger(
      "MEDIA_MAX_BYTES",
      env["MEDIA_MAX_BYTES"],
      67_108_864,
      1_048_576,
      536_870_912,
    ),
  };
}
