import { normalizeOrigin, parseAllowedOrigins } from "./urls.js";
import {
  DEFAULT_ANDROID_VERSION,
  DEFAULT_DEVICE_NAME,
  isValidDeviceName,
  type WhatsAppBrowser,
} from "./whatsapp/browser.js";

export interface BridgeConfig {
  port: number;
  bindAddr: string;
  bridgeToken: string;
  logLevel: string;
  /** Exact origins allowed for caller-supplied start URLs (loopback is implicit). */
  allowedOrigins: string[];
  /** Use the in-process fake adapter instead of Baileys. */
  mockWhatsapp: boolean;
  /** Number of retries after the initial event delivery attempt. */
  eventRetryAttempts: number;
  /** Download and archive media found in history sync messages. */
  downloadHistoryMedia: boolean;
  /** Emit text messages found during history sync. */
  importHistoryMessages: boolean;
  /** Run one bounded media backfill pass as soon as the session connects. */
  mediaBackfillOnStart: boolean;
  /** Messages per automatic backfill pass (`MEDIA_BACKFILL_LIMIT`). */
  mediaBackfillLimit: number;
  /** Throttle between two backfill downloads, in milliseconds. */
  mediaBackfillDelayMs: number;
  /** Where the backfill keeps its resume cursor. */
  mediaBackfillStatePath: string;
  /** Directory for the per-user durable poll state files (`""` disables). */
  pollStateDir: string;
  /**
   * Maximum concurrent event deliveries. Keep at 1 for ordered delivery: a
   * receipt must not overtake the message event that stores its row.
   */
  eventConcurrency: number;
  /** Maximum queued + in-flight events before new events are dropped. */
  eventQueueLimit: number;
  /** Hard JSON body limit for the internal HTTP API (2 MiB). */
  bodyLimitBytes: number;
  /** Timeout for calls from the bridge to the server. */
  serverRequestTimeoutMs: number;
  /** Timeout for posting one event to the server. */
  eventRequestTimeoutMs: number;
  /** Debounce for persisting Baileys auth state. */
  credentialSaveDebounceMs: number;
  /** Historical messages per batched `history` event (1-500). */
  historyMessageBatchSize: number;
  /**
   * Companion identity for new pairings (`WA_BROWSER`, alias `WA_PAIRED_AS`):
   * `web` (default) or experimental `android` for view-once media.
   */
  whatsappBrowser: WhatsAppBrowser;
  /** Android metadata slot in the Android companion tuple (`WA_ANDROID_VERSION`). */
  whatsappAndroidVersion: string;
  /**
   * Linked-device label shown by WhatsApp for new Android pairings
   * (`WA_DEVICE_NAME`, default `ppipac`). Rendered as `Android (<name>)`.
   */
  whatsappDeviceName: string;
}

export const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 3001;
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

function parseWhatsAppBrowser(
  env: NodeJS.ProcessEnv,
): WhatsAppBrowser {
  const raw = [env["WA_BROWSER"], env["WA_PAIRED_AS"]].find(
    (value) => value !== undefined && value.trim() !== "",
  );
  if (raw === undefined) return "web";
  const value = raw.trim().toLowerCase();
  if (value === "web" || value === "android") return value;
  throw new Error(`WA_BROWSER must be "web" or "android", got: ${raw}`);
}

function parseAndroidVersion(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === "") return DEFAULT_ANDROID_VERSION;
  const value = raw.trim();
  if (!/^\d{1,2}(\.\d{1,2}){0,2}$/.test(value)) {
    throw new Error(
      `WA_ANDROID_VERSION must look like "13" or "14.0", got: ${raw}`,
    );
  }
  return value;
}

function parseDeviceName(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === "") return DEFAULT_DEVICE_NAME;
  const value = raw.trim();
  if (!isValidDeviceName(value)) {
    throw new Error(
      `WA_DEVICE_NAME must be 1-32 characters of letters, digits, spaces, ".", "_" or "-", starting with a letter or digit, got: ${raw}`,
    );
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const allowedOrigins = parseAllowedOrigins(env["BRIDGE_ALLOWED_ORIGINS"]);
  for (const key of ["SERVER_INTERNAL_URL", "EVENT_SINK_URL"] as const) {
    const raw = env[key];
    if (raw === undefined || raw.trim() === "") continue;
    const origin = normalizeOrigin(raw);
    if (origin !== null && !allowedOrigins.includes(origin)) {
      allowedOrigins.push(origin);
    }
  }

  const whatsappBrowser = parseWhatsAppBrowser(env);
  return {
    port: parsePort(env["BRIDGE_PORT"]),
    bindAddr: env["BRIDGE_BIND_ADDR"] ?? "127.0.0.1",
    bridgeToken: env["BRIDGE_TOKEN"] ?? "",
    logLevel: env["LOG_LEVEL"] ?? env["BRIDGE_LOG_LEVEL"] ?? "info",
    allowedOrigins,
    mockWhatsapp: parseBoolean(env["MOCK_WHATSAPP"], false),
    eventRetryAttempts: parseInteger(
      "EVENT_RETRY_ATTEMPTS",
      env["EVENT_RETRY_ATTEMPTS"],
      5,
      0,
      10,
    ),
    downloadHistoryMedia: parseBoolean(env["DOWNLOAD_HISTORY_MEDIA"], false),
    importHistoryMessages: parseBoolean(env["IMPORT_HISTORY_MESSAGES"], true),
    mediaBackfillOnStart: parseBoolean(env["MEDIA_BACKFILL_ON_START"], false),
    mediaBackfillLimit: parseInteger(
      "MEDIA_BACKFILL_LIMIT",
      env["MEDIA_BACKFILL_LIMIT"],
      20,
      1,
      5_000,
    ),
    mediaBackfillDelayMs: parseInteger(
      "MEDIA_BACKFILL_DELAY_MS",
      env["MEDIA_BACKFILL_DELAY_MS"],
      1_500,
      0,
      60_000,
    ),
    mediaBackfillStatePath:
      env["MEDIA_BACKFILL_STATE"] ?? ".run/media-backfill.json",
    pollStateDir: env["POLL_STATE_DIR"] ?? ".run",
    eventConcurrency: parseInteger("EVENT_CONCURRENCY", env["EVENT_CONCURRENCY"], 1, 1, 32),
    eventQueueLimit: parseInteger("EVENT_QUEUE_LIMIT", env["EVENT_QUEUE_LIMIT"], 5000, 1, 100_000),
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
    credentialSaveDebounceMs: parseInteger(
      "CREDENTIAL_SAVE_DEBOUNCE_MS",
      env["CREDENTIAL_SAVE_DEBOUNCE_MS"],
      500,
      0,
      10_000,
    ),
    historyMessageBatchSize: parseInteger(
      "HISTORY_MESSAGE_BATCH_SIZE",
      env["HISTORY_MESSAGE_BATCH_SIZE"],
      100,
      1,
      500,
    ),
    whatsappBrowser,
    whatsappAndroidVersion:
      whatsappBrowser === "android"
        ? parseAndroidVersion(env["WA_ANDROID_VERSION"])
        : DEFAULT_ANDROID_VERSION,
    whatsappDeviceName:
      whatsappBrowser === "android"
        ? parseDeviceName(env["WA_DEVICE_NAME"])
        : DEFAULT_DEVICE_NAME,
  };
}
