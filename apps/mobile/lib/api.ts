/**
 * Thin typed facade over @ppipac/client-core's ApiClient.
 *
 * The base URL and token are module state because non-React helpers (media,
 * realtime, sync) need them too. AuthProvider is the only writer.
 */

import {
  ApiClient,
  ApiError,
  isApiError,
} from "@ppipac/client-core";
import type {
  AuthResponse,
  Chat,
  ChatMediaFilter,
  ChatMediaPage,
  ChatParticipant,
  ChatParticipantsResponse,
  DriveBackupList,
  DriveConnectRequest,
  DriveConnectResponse,
  EncryptedVault,
  ChatsResponse,
  EnableRuleRequest,
  Health,
  LockResponse,
  User,
  LoginRequest,
  LoginResponse,
  MarkAllReadRequest,
  MediaKind,
  MediaRef,
  MediaResponse,
  Message,
  MessagePatch,
  NotificationLevel,
  OkResponse,
  PatchChatResponse,
  PreferencePatch,
  RegisterRequest,
  ReorderRulesRequest,
  Rule,
  RuleInput,
  RulePatch,
  RulePreviewRequest,
  RulePreviewResponse,
  RuleRun,
  RuleRunsResponse,
  RulesResponse,
  Reminder,
  RemindersResponse,
  ScheduledMessage,
  ScheduledMessagesResponse,
  SessionResponse,
  Source,
  UnlockResponse,
  UserPreferences,
  UsernameCheckRequest,
  Vault,
  UsernameCheckResponse,
  WhatsAppStatus,
} from "@ppipac/contracts";

import { translateCurrent } from "./i18n/locales";
import { avatarQueryString } from "./avatars";
import { bootstrapQuery, syncQuery } from "./sync-params";
import { uploadFormFields } from "./upload-fields";
import { getCachedServerUrl } from "./settings";
import {
  applyOutcome,
  isNetworkFailure,
  type ConnectivitySnapshot,
} from "./offline";
import {
  loginErrorText,
  normalizeAccounts,
  normalizeChat,
  normalizeLoginMethod,
  normalizeMessage,
  normalizePoll,
  normalizeSources,
  normalizeTranscriptResponse,
  pollFromResponse,
  type ChatGroupSettingsPatch,
  type ChatGroupState,
  type GroupParticipantAction,
} from "./beta";
import { normalizeCaptchaChallenge } from "./captcha";
import {
  normalizeDriveBackupList,
  normalizeDriveBackupStatus,
} from "./drive-backup";
import {
  normalizeDeleteServerBackupsResult,
  normalizeMoveServerBackupsResult,
  normalizeServerBackupStatus,
  type DeleteServerBackupsResult,
  type MoveServerBackupsResult,
  type ServerBackupStatus,
} from "./server-backup";
import {
  parseDriveFileErrors,
  type DriveFileError,
  type DriveSettingsUpdate,
  type DriveStatus,
} from "./drive-media";
import { mediaErrorKey } from "./drive-offload";
import {
  parseRestoreBackups,
  parseRestoreStatus,
  type RestoreBackupList,
  type RestoreStatus,
} from "./drive-restore";
import {
  normalizeDirectorySearchResponse,
  normalizeDirectStartResponse,
} from "./directory-normalize";
import { chatNotificationPatch } from "./notification-level";
import {
  normalizePairingSnapshot,
  type PairingSnapshot,
} from "./pairing";
import {
  normalizeInstagramFeedPage,
  normalizeInstagramReelsPage,
} from "./experimental-instagram";
import {
  absolutizeInstagramFeedPage,
  absolutizeInstagramReelsPage,
} from "./media-playback";
import {
  normalizeInstagramComment,
  normalizeInstagramCommentsPage,
} from "./instagram-comments";
import { normalizeInstagramStoriesPage } from "./instagram-stories";
import {
  normalizeInstagramMediaResponse,
  type InlineInstagramMedia,
} from "./instagram-reel-link";
import { mergePreferences } from "./preferences";
import {
  normalizeTikTokOEmbedResponse,
  tiktokOEmbedErrorCode,
} from "./tiktok-feed";
import type {
  AccountCreate,
  AccountLoginResult,
  AccountLoginVerifyRequest,
  AccountPatch,
  AccountQrStart,
  AccountQrStatus,
  AccountsResponse,
  BootstrapPayload,
  BetaChat,
  BetaMessage,
  BetaMessageCreate,
  BetaMessagePage,
  BridgeAccount,
  ChatSource,
  DirectorySearchResult,
  DirectStartRequest,
  DirectStartResult,
  InstagramComment,
  InstagramCommentsPage,
  InstagramFeedPage,
  InstagramMediaLikeResult,
  InstagramReelsPage,
  InstagramStoriesPage,
  MessageTranscription,
  MessageContext,
  Poll,
  PollCreate,
  SearchChatRef,
  SearchOptions,
  SearchResponse,
  SmsDeviceRegistration,
  SmsStatus,
  SourcesResponse,
  SyncPayload,
  TikTokOEmbedResponse,
  UploadAsset,
} from "./types";

const API = "/api/v1";

/**
 * Server-side `login/verify` can spend up to 75 s in the Snapchat headless
 * Chromium verification; keep the client timeout comfortably above it so a
 * structured bridge error/result reaches the UI instead of a local timeout.
 */
export const ACCOUNT_LOGIN_VERIFY_TIMEOUT_MS = 90_000;

let client: ApiClient | null = null;
let token: string | null = null;
let baseUrl: string | null = null;
/**
 * Bumped whenever the authenticated session changes (token, logout, server).
 * Async work such as bootstrap/sync captures it and discards results that
 * belong to an earlier account instead of writing them into the new cache.
 */
let sessionGeneration = 0;
let onUnauthorized: (() => void) | null = null;
let onLocked: (() => void) | null = null;

export function getSessionGeneration(): number {
  return sessionGeneration;
}

export function setApiToken(next: string | null): void {
  if (next !== token) sessionGeneration += 1;
  token = next;
}

/** Orphan requests still running, although the session stays the same. */
export function startNewSessionGeneration(): void {
  sessionGeneration += 1;
}

export function getApiToken(): string | null {
  return token;
}

export function setApiBaseUrl(next: string): void {
  const normalized = next.replace(/\/+$/, "");
  if (normalized !== baseUrl) sessionGeneration += 1;
  baseUrl = normalized;
  client = new ApiClient({
    baseUrl,
    getToken: () => token,
    timeoutMs: 20_000,
  });
}

export function getApiBaseUrl(): string {
  return baseUrl ?? getCachedServerUrl() ?? "";
}

export function setApiStatusHandlers(handlers: {
  onUnauthorized?: (() => void) | null;
  onLocked?: (() => void) | null;
}): void {
  if ("onUnauthorized" in handlers) onUnauthorized = handlers.onUnauthorized ?? null;
  if ("onLocked" in handlers) onLocked = handlers.onLocked ?? null;
}

/* --------------------------------------------------------- connectivity */

/**
 * Whether the last thing we heard from the server went through.
 *
 * The app has no NetInfo (a new native module would mean a new APK and split
 * the OTA path), so this is derived from what requests actually did: any
 * response marks contact, only a network-class failure (no route, DNS,
 * timeout) means offline. A 401 or a 5xx leaves it untouched — it says
 * nothing about the connection. The rules themselves live in ./offline so they
 * can be tested without React.
 */
let connectivity: ConnectivitySnapshot = {
  state: "online",
  lastContactAt: null,
};

const connectivityListeners = new Set<() => void>();

export function getConnectivity(): ConnectivitySnapshot {
  return connectivity;
}

export function subscribeConnectivity(listener: () => void): () => void {
  connectivityListeners.add(listener);
  return () => {
    connectivityListeners.delete(listener);
  };
}

/**
 * Publish only what a surface can see. The banner prints whole minutes, so a
 * success inside the same minute must not re-render every subscriber; keeping
 * the previous object also keeps `useSyncExternalStore` stable between
 * notifications.
 */
function publishConnectivity(next: ConnectivitySnapshot): void {
  if (next === connectivity) return;
  const visible =
    next.state !== connectivity.state ||
    (next.lastContactAt === null) !== (connectivity.lastContactAt === null) ||
    (next.lastContactAt !== null &&
      connectivity.lastContactAt !== null &&
      Math.abs(next.lastContactAt - connectivity.lastContactAt) >= 60_000);
  if (!visible) return;
  connectivity = next;
  for (const listener of connectivityListeners) listener();
}

function noteContact(): void {
  publishConnectivity(
    applyOutcome(connectivity, { kind: "contact", at: Date.now() }),
  );
}

function noteFailure(error: unknown): void {
  publishConnectivity(
    applyOutcome(connectivity, {
      kind: "failure",
      at: Date.now(),
      error,
    }),
  );
}

/** Report contact made outside the shared client (the upload XHR, the update fetch). */
export function reportNetworkContact(): void {
  noteContact();
}

export function reportNetworkFailure(error: unknown): void {
  noteFailure(error);
}

/**
 * Seed the banner with the last sync the cache recorded. Only fills a hole: a
 * live request is always a better answer than a stored hint.
 */
export function noteCachedLastContact(at: number | null): void {
  if (at === null || !Number.isFinite(at) || connectivity.lastContactAt !== null) {
    return;
  }
  publishConnectivity({ ...connectivity, lastContactAt: at });
}

/** An explicit reachability check, used by the banner's retry. */
export async function probeConnectivity(): Promise<boolean> {
  const origin = getApiBaseUrl();
  if (!origin) return false;
  try {
    await api.health(origin, { timeoutMs: 6_000, retries: 0 });
    noteContact();
    return true;
  } catch (error) {
    if (isNetworkFailure(error)) {
      noteFailure(error);
      return false;
    }
    // The server answered, even if it answered with an error: the route works.
    noteContact();
    return true;
  }
}

function requireClient(): ApiClient {
  if (!client) {
    throw new ApiError(0, "not_configured", translateCurrent("err.noServerConfigured"));
  }
  return client;
}

function driveStatusOrThrow(raw: unknown): DriveStatus {
  const status = normalizeDriveBackupStatus(raw);
  if (!status) {
    throw new ApiError(
      500,
      "invalid_response",
      "Google Drive backup response was invalid",
    );
  }
  return status;
}

function serverBackupStatusOrThrow(raw: unknown): ServerBackupStatus {
  const status = normalizeServerBackupStatus(raw);
  if (!status) {
    throw new ApiError(
      500,
      "invalid_response",
      "Server backup status response was invalid",
    );
  }
  return status;
}

function restoreStatusOrThrow(raw: unknown): RestoreStatus | null {
  const restore = parseRestoreStatus(raw);
  if (restore === undefined) {
    throw new ApiError(500, "invalid_response", "Restore response was invalid");
  }
  return restore;
}

function isMissingPairingRoute(error: unknown): boolean {
  return (
    isMissingEndpoint(error) ||
    (isApiError(error) &&
      ["not_found", "unsupported_capability", "not_implemented"].includes(
        error.code,
      ))
  );
}

/** Watch authenticated failures for session expiry and auto-lock. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    noteContact();
    return result;
  } catch (error) {
    noteFailure(error);
    watchAuthFailure(error);
    throw error;
  }
}

function watchAuthFailure(error: unknown): void {
  if (!isApiError(error)) return;
  if (error.status === 401) onUnauthorized?.();
  if (error.status === 423) onLocked?.();
}

/**
 * Instagram's expired-session 401 shares HTTP status with ppipac's own auth.
 * The server marks the Instagram case with `instagram_session_expired` so it
 * surfaces as "reconnect in Accounts" instead of signing the person out of
 * ppipac. Any other 401 still runs the normal auth handler.
 */
async function guardedInstagram<T>(run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    noteContact();
    return result;
  } catch (error) {
    noteFailure(error);
    if (!(isApiError(error) && error.code === "instagram_session_expired")) {
      watchAuthFailure(error);
    }
    throw error;
  }
}

function clientFor(url: string): ApiClient {
  return new ApiClient({
    baseUrl: url.replace(/\/+$/, ""),
    getToken: () => null,
    timeoutMs: 12_000,
    retries: 1,
  });
}

/** Some beta endpoints may wrap the message; accept both shapes. */
function messageEnvelope(raw: unknown): unknown {
  if (raw && typeof raw === "object" && "message" in raw) {
    const inner = (raw as { message?: unknown }).message;
    if (inner && typeof inner === "object") return inner;
  }
  return raw;
}

/** Start/stop/logout return the updated account when the server supplies it. */
async function accountAction(
  id: string,
  action: "start" | "stop" | "logout",
): Promise<BridgeAccount | null> {
  const raw = await guarded(() =>
    requireClient().post<BridgeAccount | { account?: BridgeAccount } | null>(
      `${API}/accounts/${encodeURIComponent(id)}/${action}`,
      undefined,
      action === "start" ? { timeoutMs: 60_000 } : undefined,
    ),
  );
  if (!raw) return null;
  return normalizeAccounts([(raw as { account?: BridgeAccount }).account ?? raw])[0] ?? null;
}

function normalizeLoginResult(raw: unknown): AccountLoginResult {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const state = typeof record?.state === "string" ? record.state : "";
  if (!state) {
    throw new ApiError(500, "invalid_response", translateCurrent("err.invalidLoginResponse"));
  }
  const detail =
    typeof record?.detail === "string" && record.detail.trim()
      ? record.detail
      : null;
  const method = normalizeLoginMethod(record?.method ?? record?.two_factor_method);
  const destination =
    typeof record?.destination === "string" && record.destination.trim()
      ? record.destination.trim().slice(0, 120)
      : null;
  const code =
    typeof record?.code === "string" && record.code.trim()
      ? record.code.trim().slice(0, 80)
      : null;
  const loginUrl =
    typeof record?.login_url === "string" && record.login_url.trim()
      ? record.login_url.trim().slice(0, 2048)
      : null;
  const userAgent =
    typeof record?.user_agent === "string" && record.user_agent.trim()
      ? record.user_agent.trim().slice(0, 512)
      : null;
  const cookieDomains = Array.isArray(record?.cookie_domains)
    ? record.cookie_domains
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim())
        .filter(Boolean)
        .slice(0, 32)
    : null;
  return {
    state,
    detail,
    code,
    captcha: normalizeCaptchaChallenge(record?.captcha),
    method,
    destination,
    login_url: loginUrl,
    user_agent: userAgent,
    cookie_domains: cookieDomains && cookieDomains.length > 0 ? cookieDomains : null,
  };
}

/**
 * Parse `POST /login/qr`. The bridge may answer with `state: "error"` and a
 * `detail` instead of a code (Discord refused, bridge shutting down), so a
 * missing QR is reported to the sheet rather than thrown: the person sees the
 * reason instead of a generic failure. `expires_in` is optional; 0 means the
 * screen shows the code without a countdown.
 */
function normalizeQrStart(raw: unknown): AccountQrStart {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const qr = typeof record?.qr === "string" && record.qr.trim() ? record.qr.trim() : null;
  const seconds = record?.expires_in ?? record?.expiresIn;
  const state =
    typeof record?.state === "string" && record.state
      ? record.state
      : qr
        ? "pending"
        : "error";
  return {
    state,
    qr,
    expires_in:
      typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
        ? seconds
        : 0,
    detail:
      typeof record?.detail === "string" && record.detail.trim()
        ? record.detail
        : null,
  };
}

/** Parse `GET /login/qr`; beta.ts turns the state into a UI phase. */
function normalizeQrStatus(raw: unknown): AccountQrStatus {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const state = typeof record?.state === "string" ? record.state : "";
  if (!state) {
    throw new ApiError(500, "invalid_response", translateCurrent("err.emptyQrStatus"));
  }
  const detail =
    typeof record?.detail === "string" && record.detail.trim()
      ? record.detail
      : null;
  return { state, detail };
}

/**
 * Older servers answer 404/405/501 for beta endpoints that have not shipped
 * yet (for example `/sources` and `/accounts` on a phase-1 server).
 */
export function isMissingEndpoint(error: unknown): boolean {
  return isApiError(error) && [404, 405, 501].includes(error.status);
}

/** Alias kept for the sync layer's historical name. */
export const isNotFound = isMissingEndpoint;

/** The server's vault is locked; the global handler already shows the unlock. */
export function isLocked(error: unknown): boolean {
  return error instanceof ApiError && error.status === 423;
}

/** Alias used by the beta queries and screens for the same predicate. */
export const isUnsupported = isMissingEndpoint;

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return error.code === "timeout"
        ? translateCurrent("err.timeout")
        : translateCurrent("err.unreachable");
    }
    const loginMessage = loginErrorText(error.code, error.status, error.message);
    if (loginMessage) return loginMessage;
    // "media_*" says exactly what is wrong with a file; the status does not.
    const mediaKey = error.code.startsWith("media_")
      ? mediaErrorKey(error.code)
      : null;
    if (mediaKey) return translateCurrent(mediaKey);
    switch (error.code) {
      case "unsupported_capability":
        return translateCurrent("err.unsupportedCapability");
      case "account_not_found":
        return translateCurrent("err.accountNotFound");
      case "bridge_unavailable":
        return translateCurrent("err.bridgeUnavailable");
      case "poll_closed":
        return translateCurrent("err.pollClosed");
      case "already_voted":
        return translateCurrent("err.alreadyVoted");
      case "encrypted_required":
      case "plain_mode":
      case "plain_mode_unsupported":
      case "storage_mode_unsupported":
        return translateCurrent("err.encryptedRequired");
      case "index_building":
        return translateCurrent("err.indexBuilding");
      case "not_audio":
      case "transcription_not_audio":
        return translateCurrent("voice.transcriptionNotAudio");
      case "transcription_failed":
      case "transcribe_failed":
        return translateCurrent("voice.transcriptionFailed");
      case "transcription_unavailable":
      case "transcription_unsupported":
        return translateCurrent("voice.transcriptionUnsupported");
      default:
        break;
    }
    switch (error.status) {
      case 400:
      case 422:
        if (error.code.toLowerCase().includes("audio")) {
          return translateCurrent("voice.transcriptionNotAudio");
        }
        return error.message || translateCurrent("err.requestFailed");
      case 401:
        return translateCurrent("err.sessionEnded");
      case 403:
        return translateCurrent("err.forbidden");
      case 409:
        return translateCurrent("err.conflict");
      case 410:
        return translateCurrent("err.viewOnceOpened");
      case 423:
        return translateCurrent("err.vaultLocked");
      case 502:
        return translateCurrent("err.bridgeUnavailable");
      case 413:
        return translateCurrent("err.fileTooLarge");
      default:
        return error.message || translateCurrent("err.requestFailed");
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return translateCurrent("err.requestFailed");
}

/** What every group route answers: the metadata the bridge just reported. */
interface ChatGroupStateResponse {
  remote_id?: unknown;
  subject?: unknown;
  description?: unknown;
  announce?: unknown;
  locked?: unknown;
  approval_required?: unknown;
  participants?: unknown;
  viewer_admin?: unknown;
  /** Mutations answer `{ chat, group }`; the read route answers flat. */
  group?: ChatGroupStateResponse;
}

function groupAdminValue(value: unknown): ChatParticipant["admin"] {
  return value === "admin" || value === "superadmin" ? value : null;
}

function groupStateFromResponse(body: ChatGroupStateResponse): ChatGroupState {
  const source = body.group ?? body;
  const participants = Array.isArray(source.participants)
    ? (source.participants as ChatParticipant[])
    : [];
  return {
    remote_id: typeof source.remote_id === "string" ? source.remote_id : "",
    subject: typeof source.subject === "string" ? source.subject : null,
    description:
      typeof source.description === "string" ? source.description : null,
    announce: source.announce === true,
    locked: source.locked === true,
    approval_required: source.approval_required === true,
    participants,
    viewer_admin: groupAdminValue(source.viewer_admin),
  };
}

export const api = {
  /* ---------------------------------------------------------------- system */
  health: (
    url: string,
    options: { timeoutMs?: number; retries?: number } = {},
  ): Promise<Health> =>
    new ApiClient({
      baseUrl: url.replace(/\/+$/, ""),
      getToken: () => null,
      timeoutMs: options.timeoutMs ?? 12_000,
      retries: options.retries ?? 1,
    }).get<Health>(`${API}/health`),

  /* ------------------------------------------------------------------ auth */

  register: (
    body: Extract<RegisterRequest, { storage_mode: "encrypted" }>,
  ): Promise<AuthResponse> =>
    clientFor(baseUrl ?? "").post<AuthResponse>(`${API}/auth/register`, body),

  /**
   * Ask whether a name can be registered, before deriving a vault key. The
   * key derivation is deliberately slow, so a taken name should fail here
   * rather than after a minute of hashing.
   */
  checkUsername: (body: UsernameCheckRequest): Promise<UsernameCheckResponse> =>
    clientFor(baseUrl ?? "").post<UsernameCheckResponse>(`${API}/auth/username`, body),

  login: (body: LoginRequest): Promise<LoginResponse> =>
    clientFor(baseUrl ?? "").post<LoginResponse>(`${API}/auth/login`, body),

  session: (): Promise<SessionResponse> =>
    guarded(() => requireClient().get<SessionResponse>(`${API}/auth/session`)),

  unlock: (dekB64: string): Promise<UnlockResponse> =>
    guarded(() =>
      requireClient().post<UnlockResponse>(`${API}/auth/unlock`, {
        dek_b64: dekB64,
      }),
    ),

  /** Replace the stored vault after the client re-wraps its DEK. */
  replaceVault: (vault: EncryptedVault): Promise<{ vault: Vault }> =>
    requireClient().put<{ vault: Vault }>(`${API}/auth/vault`, { vault }),

  /**
   * Change the account password and sign other devices out. `vault` is the vault
   * re-wrapped with the new password, required when the password unlocks it.
   */
  changePassword: (body: {
    current_password: string;
    new_password: string;
    vault?: EncryptedVault;
  }): Promise<OkResponse> =>
    requireClient().post<OkResponse>(`${API}/auth/password`, body),

  /** Set or, with null, clear the name other people see. */
  updateProfile: (displayName: string | null): Promise<{ user: User }> =>
    requireClient().patch<{ user: User }>(`${API}/auth/profile`, {
      display_name: displayName,
    }),

  lock: (): Promise<LockResponse> =>
    requireClient().post<LockResponse>(`${API}/auth/lock`),

  logout: (): Promise<OkResponse> =>
    requireClient().post<OkResponse>(`${API}/auth/logout`),

  /* ----------------------------------------------------------- preferences */

  /**
   * The server always answers with the full flat map, but a partial or older
   * reply is merged over the contract defaults so the UI never sees holes.
   */
  getPreferences: async (): Promise<UserPreferences> => {
    const raw = await guarded(() =>
      requireClient().get<UserPreferences>(`${API}/preferences`),
    );
    return mergePreferences(raw);
  },

  /** PATCH a subset of keys; the response is the full merged object. */
  updatePreferences: async (
    patch: PreferencePatch,
  ): Promise<UserPreferences> => {
    const raw = await guarded(() =>
      requireClient().patch<UserPreferences>(`${API}/preferences`, patch),
    );
    return mergePreferences(raw);
  },

  /* ---------------------------------------------------------------- export */

  /**
   * Whole-account backup as JSON text. Deleted rows are included by default;
   * media bytes are base64-encoded only when `includeMedia` is set, so the
   * caller decides whether the file should carry attachments.
   */
  exportAccount: async (
    options: { includeDeleted?: boolean; includeMedia?: boolean } = {},
  ): Promise<string> => {
    const params: string[] = [];
    if (options.includeDeleted === false) params.push("include_deleted=0");
    if (options.includeMedia) params.push("include_media=1");
    const suffix = params.length > 0 ? `?${params.join("&")}` : "";
    return guarded(async () => {
      const response = await requireClient().download(`${API}/export${suffix}`);
      return response.text();
    });
  },

  /* ----------------------------------------------------------------- chats */

  chats: (
    options: {
      source?: ChatSource;
      account_id?: string | null;
      include_snoozed?: boolean;
    } = {},
  ): Promise<ChatsResponse> => {
    const query: Record<string, string> = {};
    if (options.source) query.source = options.source;
    if (options.account_id) query.account_id = options.account_id;
    if (options.include_snoozed) query.include_snoozed = "1";
    return guarded(() =>
      requireClient().get<ChatsResponse>(
        `${API}/chats`,
        Object.keys(query).length > 0 ? { query } : {},
      ),
    );
  },

  /** Find the chat a locked-vault notification was about (404 when unknown). */
  resolveChat: (remoteId: string, accountId: string | null): Promise<Chat> =>
    guarded(() =>
      requireClient().get<Chat>(`${API}/chats/resolve`, {
        query: {
          remote_id: remoteId,
          ...(accountId ? { account_id: accountId } : {}),
        },
      }),
    ),

  openDirectChat: (username: string): Promise<Chat> =>
    guarded(() => requireClient().post<Chat>(`${API}/chats/direct`, { username })),

  /**
   * Unified "New chat" directory search across every connected source.
   * An empty/omitted query asks the server for recent direct chats only and
   * makes no bridge calls. `signal` cancels a stale debounced request.
   */
  directorySearch: async (
    q: string,
    options: { source?: Source; limit?: number; signal?: AbortSignal } = {},
  ): Promise<DirectorySearchResult> => {
    const query: Record<string, string> = {};
    const term = q.trim();
    if (term) query.q = term;
    if (options.source) query.source = options.source;
    if (options.limit !== undefined) query.limit = String(options.limit);
    const raw = await guarded(() =>
      requireClient().get<unknown>(`${API}/directory/search`, {
        ...(Object.keys(query).length > 0 ? { query } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      }),
    );
    const result = normalizeDirectorySearchResponse(raw);
    if (!result) {
      throw new ApiError(
        500,
        "invalid_response",
        translateCurrent("err.requestFailed"),
      );
    }
    return result;
  },

  /**
   * Open or create a direct chat on one connected source. The server owns
   * account precedence and identifier conflict rules; payload builders live
   * in `lib/new-chat.ts`.
   */
  startDirectChat: async (
    body: DirectStartRequest,
  ): Promise<DirectStartResult> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(`${API}/chats/direct/start`, body),
    );
    const result = normalizeDirectStartResponse(raw);
    if (!result) {
      throw new ApiError(
        500,
        "invalid_response",
        translateCurrent("err.requestFailed"),
      );
    }
    return result;
  },

  /**
   * Open or reuse the 1:1 direct chat with the sender of a group message.
   * Only sources advertising `private_reply` (WhatsApp) support this; the
   * server rejects deleted/outgoing/non-group messages and unresolvable
   * senders, and returns the existing chat when one already exists.
   */
  openDirectChatFromMessage: (messageId: string): Promise<Chat> =>
    guarded(() =>
      requireClient().post<Chat>(`${API}/chats/direct/from-message`, {
        message_id: messageId,
      }),
    ),

  /**
   * Open the caller's 1:1 room with clip pal.
   *
   * The server owns the assistant account, so this is a normal direct chat:
   * the inbox shows it beside people and the id is pushed like any other.
   */
  openAssistantChat: (): Promise<Chat> =>
    guarded(() => requireClient().post<Chat>(`${API}/assistant/chat`)),

  updateChat: (
    chatId: string,
    patch: {
      title?: string;
      archived?: boolean;
      muted?: boolean;
      notification_level?: NotificationLevel;
      pinned?: boolean;
      labels?: string[];
      draft?: string | null;
    },
  ): Promise<PatchChatResponse> => {
    // Old servers ignore `notification_level`; send the matching legacy
    // `muted` boolean so mute/unmute still works there. New servers give the
    // explicit level precedence (mentions is not clobbered by `muted: false`).
    const body = patch.notification_level
      ? {
          ...patch,
          muted:
            patch.muted ??
            chatNotificationPatch(patch.notification_level).muted,
        }
      : patch;
    return guarded(() =>
      requireClient().patch<PatchChatResponse>(
        `${API}/chats/${encodeURIComponent(chatId)}`,
        body,
      ),
    );
  },

  /* ------------------------------------------------------ scheduled/reminders */

  snoozeChat: (chatId: string, until: string): Promise<Chat> =>
    guarded(() =>
      requireClient().post<Chat>(`${API}/chats/${encodeURIComponent(chatId)}/snooze`, {
        until,
      }),
    ),

  unsnoozeChat: (chatId: string): Promise<Chat> =>
    guarded(() =>
      requireClient().delete<Chat>(`${API}/chats/${encodeURIComponent(chatId)}/snooze`),
    ),

  scheduled: async (status?: string): Promise<ScheduledMessage[]> => {
    const raw = await guarded(() =>
      requireClient().get<ScheduledMessagesResponse>(
        `${API}/scheduled`,
        status ? { query: { status } } : {},
      ),
    );
    return Array.isArray(raw.scheduled) ? raw.scheduled : [];
  },

  scheduleMessage: (body: {
    chat_id: string;
    text?: string;
    media_ids?: string[];
    reply_to?: string;
    thread_id?: string;
    send_at: string;
    idempotency_key?: string;
  }): Promise<ScheduledMessage> =>
    guarded(() => requireClient().post<ScheduledMessage>(`${API}/scheduled`, body)),

  rescheduleScheduled: (id: string, sendAt: string): Promise<ScheduledMessage> =>
    guarded(() =>
      requireClient().patch<ScheduledMessage>(
        `${API}/scheduled/${encodeURIComponent(id)}`,
        { send_at: sendAt },
      ),
    ),

  cancelScheduled: (id: string): Promise<ScheduledMessage> =>
    guarded(() =>
      requireClient().delete<ScheduledMessage>(`${API}/scheduled/${encodeURIComponent(id)}`),
    ),

  retryScheduled: (id: string): Promise<ScheduledMessage> =>
    guarded(() =>
      requireClient().post<ScheduledMessage>(
        `${API}/scheduled/${encodeURIComponent(id)}/retry`,
      ),
    ),

  remindMessage: (
    messageId: string,
    at: string,
    note?: string | null,
  ): Promise<Reminder> =>
    guarded(() =>
      requireClient().post<Reminder>(
        `${API}/messages/${encodeURIComponent(messageId)}/remind`,
        { at, ...(note ? { note } : {}) },
      ),
    ),

  reminders: async (includeDone = false): Promise<Reminder[]> => {
    const raw = await guarded(() =>
      requireClient().get<RemindersResponse>(
        `${API}/reminders`,
        includeDone ? { query: { include_done: "1" } } : {},
      ),
    );
    return Array.isArray(raw.reminders) ? raw.reminders : [];
  },

  updateReminder: (
    id: string,
    patch: { at?: string; note?: string | null; done?: boolean },
  ): Promise<Reminder> =>
    guarded(() =>
      requireClient().patch<Reminder>(`${API}/reminders/${encodeURIComponent(id)}`, patch),
    ),

  deleteReminder: (id: string): Promise<OkResponse> =>
    guarded(() =>
      requireClient().delete<OkResponse>(`${API}/reminders/${encodeURIComponent(id)}`),
    ),

  chat: async (id: string): Promise<BetaChat> => {
    const raw = await guarded(() =>
      requireClient().get<Chat>(`${API}/chats/${encodeURIComponent(id)}`),
    );
    const chat = normalizeChat(raw);
    if (!chat) throw new ApiError(500, "invalid_response", "Chat response was invalid");
    return chat;
  },

  messages: (
    chatId: string,
    options: { before?: string | null; limit?: number; thread_id?: string | null } = {},
  ): Promise<BetaMessagePage> => {
    const query: Record<string, string | number> = {
      limit: options.limit ?? 50,
      compact: 1,
    };
    if (options.before) query.before = options.before;
    if (options.thread_id) query.thread_id = options.thread_id;
    return guarded(async () => {
      const page = await requireClient().get<BetaMessagePage>(
        `${API}/chats/${encodeURIComponent(chatId)}/messages`,
        { query },
      );
      return {
        ...page,
        messages: page.messages.flatMap((message) => {
          const normalized = normalizeMessage(message);
          return normalized ? [normalized] : [];
        }),
      };
    });
  },

  /**
   * One page of a chat's Media tab (media attachments, files, audio and
   * extracted links) plus whole-chat counts for every filter.
   */
  chatMedia: (
    chatId: string,
    options: { kind?: ChatMediaFilter; before?: string | null; limit?: number } = {},
  ): Promise<ChatMediaPage> => {
    const query: Record<string, string | number> = {
      kind: options.kind ?? "all",
      limit: options.limit ?? 60,
    };
    if (options.before) query.before = options.before;
    return guarded(() =>
      requireClient().get<ChatMediaPage>(
        `${API}/chats/${encodeURIComponent(chatId)}/media`,
        { query },
      ),
    );
  },

  /** Full-text search across the authenticated user's messages. */
  search: async (options: SearchOptions): Promise<SearchResponse> => {
    const query: Record<string, string | number> = { q: options.q };
    if (options.source) query.source = options.source;
    if (options.account_id) query.account_id = options.account_id;
    if (options.chat_id) query.chat_id = options.chat_id;
    if (options.kind) query.kind = options.kind;
    if (options.has_media !== undefined)
      query.has_media = options.has_media ? "1" : "0";
    if (options.starred !== undefined)
      query.starred = options.starred ? "1" : "0";
    if (options.is_group !== undefined)
      query.is_group = options.is_group ? "1" : "0";
    if (options.since !== undefined) query.since = String(options.since);
    if (options.until !== undefined) query.until = String(options.until);
    query.limit = options.limit ?? 30;
    if (options.offset) query.offset = options.offset;
    if (options.include_deleted) query.include_deleted = "1";

    const response = await guarded(() =>
      requireClient().get<SearchResponse>(`${API}/search`, {
        query,
        signal: options.signal,
      }),
    );
    // Older servers used `chats` as the chat-ref map; newer ones split it into
    // `chats` (identity hits) and `chat_refs` (message metadata).
    const rawChats = (response as { chats?: unknown }).chats;
    const chats = Array.isArray(rawChats) ? rawChats : [];
    const chatRefs =
      response.chat_refs ??
      (rawChats && typeof rawChats === "object" && !Array.isArray(rawChats)
        ? (rawChats as Record<string, SearchChatRef>)
        : {});
    return {
      ...response,
      chats,
      chat_refs: chatRefs,
      snippets: response.snippets ?? {},
      messages: response.messages.flatMap((message) => {
        const normalized = normalizeMessage(message);
        return normalized ? [normalized] : [];
      }),
    };
  },

  /** The target message plus older/newer neighbours, for search jumps. */
  messageContext: async (
    messageId: string,
    before = 25,
    after = 25,
  ): Promise<MessageContext> => {
    const response = await guarded(() =>
      requireClient().get<MessageContext>(
        `${API}/messages/${encodeURIComponent(messageId)}/context`,
        { query: { before, after } },
      ),
    );
    const normalize = (message: BetaMessage): BetaMessage | null =>
      normalizeMessage(message);
    return {
      ...response,
      message: normalize(response.message) ?? (response.message as BetaMessage),
      before: response.before.flatMap((message) => {
        const normalized = normalize(message);
        return normalized ? [normalized] : [];
      }),
      after: response.after.flatMap((message) => {
        const normalized = normalize(message);
        return normalized ? [normalized] : [];
      }),
    };
  },

  sendMessage: async (
    chatId: string,
    body: BetaMessageCreate,
  ): Promise<BetaMessage> => {
    // The snapshot is local UI/outbox metadata; the server derives it from
    // `private_reply_message_id` and never accepts a client snapshot field.
    const { private_reply_snapshot: _localSnapshot, ...wireBody } = body;
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/chats/${encodeURIComponent(chatId)}/messages`,
        wireBody,
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  editMessage: (messageId: string, body: MessagePatch): Promise<Message> =>
    guarded(() =>
      requireClient().patch<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}`,
        body,
      ),
    ),

  deleteMessage: (messageId: string, forEveryone: boolean): Promise<Message> =>
    guarded(() =>
      requireClient().delete<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}`,
        forEveryone ? { query: { for_everyone: true } } : {},
      ),
    ),

  revealMessage: (messageId: string): Promise<Message> =>
    guarded(() =>
      requireClient().post<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/reveal`,
      ),
    ),

  markViewed: (messageId: string): Promise<{ viewed: true }> =>
    guarded(() =>
      requireClient().post<{ viewed: true }>(
        `${API}/messages/${encodeURIComponent(messageId)}/viewed`,
      ),
    ),

  /**
   * Ask the server to transcribe a voice/audio message. Answers 200 `ready`
   * with the text or 202 `pending` while the bridge/server works asynchronously.
   */
  transcribeMessage: async (messageId: string): Promise<MessageTranscription> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/messages/${encodeURIComponent(messageId)}/transcribe`,
        {},
      ),
    );
    const result = normalizeTranscriptResponse(raw);
    if (!result) {
      throw new ApiError(
        500,
        "invalid_response",
        "Transcription response was invalid",
      );
    }
    return result;
  },

  /** Read the current transcription state/text for a message. */
  getTranscript: async (messageId: string): Promise<MessageTranscription> => {
    const raw = await guarded(() =>
      requireClient().get<unknown>(
        `${API}/messages/${encodeURIComponent(messageId)}/transcript`,
      ),
    );
    const result = normalizeTranscriptResponse(raw);
    if (!result) {
      throw new ApiError(
        500,
        "invalid_response",
        "Transcription response was invalid",
      );
    }
    return result;
  },

  /** Optional endpoints; a 404/405 means this server has not shipped them. */
  async markRead(chatId: string): Promise<void> {
    try {
      await guarded(() =>
        requireClient().post<OkResponse>(
          `${API}/chats/${encodeURIComponent(chatId)}/read`,
        ),
      );
    } catch (error) {
      if (isUnsupported(error)) return;
      throw error;
    }
  },

  /**
   * Clear ppipac's unread counters, for one bridge source or everything.
   *
   * The server never forwards a read receipt to the network for this call, and
   * it answers with the chats it cleared so the inbox can update in place.
   */
  markAllRead: (source?: Source): Promise<ChatsResponse> => {
    // The public contract lists bridge sources only; `sms` is a chat source
    // the server knows, and an unknown one is rejected server-side anyway.
    const body: MarkAllReadRequest = source
      ? { source: source as MarkAllReadRequest["source"] }
      : {};
    return guarded(() =>
      requireClient().post<ChatsResponse>(`${API}/chats/read`, body),
    );
  },

  async sendTyping(chatId: string, isTyping: boolean): Promise<void> {
    try {
      await requireClient().post<OkResponse>(
        `${API}/chats/${encodeURIComponent(chatId)}/typing`,
        { is_typing: isTyping },
      );
    } catch (error) {
      if (isUnsupported(error)) return;
      if (isApiError(error) && error.status === 0) return;
      throw error;
    }
  },

  /* ----------------------------------------------------------------- media */

  mediaUri(
    mediaId: string,
    options: {
      thumbnail?: boolean;
      reveal?: boolean;
      open?: boolean;
      /** Request a server thumbnail width variant (`?w=` only on thumbnails). */
      width?: number;
    } = {},
  ): string {
    const suffix = options.thumbnail ? "/thumbnail" : "";
    // `open=1` is the deliberate tap that spends a view-once message's one
    // view; `reveal=1` reads the archived copy instead of spending it.
    const query = [
      options.thumbnail &&
      typeof options.width === "number" &&
      Number.isFinite(options.width) &&
      options.width > 0
        ? `w=${Math.round(options.width)}`
        : "",
      options.reveal ? "reveal=1" : "",
      options.open ? "open=1" : "",
    ]
      .filter(Boolean)
      .join("&");
    return `${getApiBaseUrl()}${API}/media/${encodeURIComponent(mediaId)}${suffix}${
      query ? `?${query}` : ""
    }`;
  },

  mediaHeaders(): Record<string, string> {
    return token ? { Authorization: `Bearer ${token}` } : {};
  },

  /**
   * Authenticated URL for a chat's cached profile photo. An optional group
   * membership version (`?v=`) busts expo-image's disk cache; the server
   * ignores it except as a client cache key. An optional display `size` (dp)
   * requests a resized server variant with `?s=64|128|256`.
   */
  chatAvatarUri(
    chatId: string,
    version?: string | null,
    size?: number | null,
  ): string {
    const base = `${getApiBaseUrl()}${API}/chats/${encodeURIComponent(chatId)}/avatar`;
    return `${base}${avatarQueryString({ version, size })}`;
  },

  /** Authenticated URL for a group participant's cached profile photo. */
  senderAvatarUri(
    chatId: string,
    senderId: string,
    size?: number | null,
  ): string {
    const base = `${getApiBaseUrl()}${API}/chats/${encodeURIComponent(chatId)}/senders/${encodeURIComponent(senderId)}/avatar`;
    return `${base}${avatarQueryString({ size })}`;
  },

  /** Register this phone's FCM token with the signed-in account. */
  async registerPushToken(token: string, locale: string): Promise<void> {
    await requireClient().post(`${API}/push/tokens`, {
      token,
      platform: "android",
      // The server writes the "unlock to read" line of a locked-vault banner.
      locale,
    });
  },

  /** Stop notifications for this device, e.g. on sign-out. */
  async unregisterPushToken(token: string): Promise<void> {
    await requireClient().post(`${API}/push/tokens/unregister`, {
      token,
      platform: "android",
    });
  },

  /** Photos already stored in ppipac, for the attachment gallery. */
  async listGallery(limit = 60): Promise<MediaRef[]> {
    const response = await requireClient().get<{ media: MediaRef[] }>(
      `${API}/media?limit=${limit}`,
    );
    return response.media;
  },

  /** Who is in a group chat; powers `@` suggestions in the composer. */
  async chatParticipants(chatId: string): Promise<ChatParticipant[]> {
    const response = await requireClient().get<ChatParticipantsResponse>(
      `${API}/chats/${chatId}/participants`,
    );
    return response.participants;
  },

  /* ------------------------------------------------------ group administration */

  /**
   * Group settings and members for an admin of the group. The server refuses
   * this for a normal member, so the sheet only calls it after it has matched
   * the signed-in account to an admin row.
   */
  chatGroup: (chatId: string): Promise<ChatGroupState> =>
    guarded(() =>
      requireClient()
        .get<ChatGroupStateResponse>(`${API}/chats/${encodeURIComponent(chatId)}/group`)
        .then(groupStateFromResponse),
    ),

  updateGroupSubject: (chatId: string, subject: string): Promise<ChatGroupState> =>
    guarded(() =>
      requireClient()
        .post<ChatGroupStateResponse>(
          `${API}/chats/${encodeURIComponent(chatId)}/group/subject`,
          { subject },
        )
        .then(groupStateFromResponse),
    ),

  updateGroupDescription: (
    chatId: string,
    description: string,
  ): Promise<ChatGroupState> =>
    guarded(() =>
      requireClient()
        .post<ChatGroupStateResponse>(
          `${API}/chats/${encodeURIComponent(chatId)}/group/description`,
          { description },
        )
        .then(groupStateFromResponse),
    ),

  updateGroupParticipants: (
    chatId: string,
    action: GroupParticipantAction,
    participants: string[],
  ): Promise<ChatGroupState> =>
    guarded(() =>
      requireClient()
        .post<ChatGroupStateResponse>(
          `${API}/chats/${encodeURIComponent(chatId)}/group/participants`,
          { action, participants },
        )
        .then(groupStateFromResponse),
    ),

  updateGroupSettings: (
    chatId: string,
    settings: ChatGroupSettingsPatch,
  ): Promise<ChatGroupState> =>
    guarded(() =>
      requireClient()
        .post<ChatGroupStateResponse>(
          `${API}/chats/${encodeURIComponent(chatId)}/group/settings`,
          settings,
        )
        .then(groupStateFromResponse),
    ),

  leaveGroup: (chatId: string): Promise<void> =>
    guarded(() =>
      requireClient()
        .post<{ ok: boolean; chat_id: string }>(
          `${API}/chats/${encodeURIComponent(chatId)}/leave`,
        )
        .then(() => undefined),
    ),

  uploadMedia(
    asset: UploadAsset,
    options: {
      kind?: MediaKind;
      viewOnce?: boolean;
      voiceNote?: boolean;
      width?: number;
      height?: number;
      durationMs?: number;
      waveform?: readonly number[];
      onProgress?: (percent: number) => void;
    } = {},
  ): Promise<MediaRef> {
    const currentToken = token;
    const origin = getApiBaseUrl();
    if (!currentToken) {
      return Promise.reject(
        new ApiError(401, "unauthorized", translateCurrent("err.noSessionToken")),
      );
    }

    const form = new FormData();
    if (asset.file) {
      form.append("file", asset.file, asset.name);
    } else {
      form.append(
        "file",
        { uri: asset.uri, name: asset.name, type: asset.type } as unknown as Blob,
      );
    }
    for (const [name, value] of uploadFormFields(options)) {
      form.append(name, value);
    }

    return new Promise<MediaRef>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${origin}${API}/media`);
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Authorization", `Bearer ${currentToken}`);
      xhr.timeout = 120_000;

      xhr.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable || event.total === 0) return;
        options.onProgress?.(
          Math.min(100, Math.round((event.loaded / event.total) * 100)),
        );
      });

      xhr.addEventListener("load", () => {
        let data: unknown = null;
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          noteContact();
          const response = data as MediaResponse | null;
          if (!response?.media) {
            reject(
              new ApiError(
                500,
                "invalid_response",
                translateCurrent("err.emptyUploadResponse"),
              ),
            );
            return;
          }
          options.onProgress?.(100);
          resolve(response.media);
          return;
        }
        // A refusal is still an answer: the route to the server works.
        noteContact();
        if (xhr.status === 401) onUnauthorized?.();
        if (xhr.status === 423) onLocked?.();
        const envelope = data as { error?: { code?: string; message?: string } } | null;
        reject(
          new ApiError(
            xhr.status,
            envelope?.error?.code ?? `http_${xhr.status}`,
            envelope?.error?.message ?? xhr.statusText,
          ),
        );
      });

      xhr.addEventListener("error", () => {
        noteFailure(
          new ApiError(0, "network_error", translateCurrent("err.couldNotReachServer")),
        );
        reject(
          new ApiError(0, "network_error", translateCurrent("err.couldNotReachServer")),
        );
      });
      xhr.addEventListener("timeout", () => {
        noteFailure(new ApiError(0, "timeout", translateCurrent("err.uploadTimedOut")));
        reject(new ApiError(0, "timeout", translateCurrent("err.uploadTimedOut")));
      });
      // An abort is not evidence either way, so it does not touch connectivity.
      xhr.addEventListener("abort", () => {
        reject(new ApiError(0, "aborted", translateCurrent("err.uploadCancelled")));
      });

      xhr.send(form);
    });
  },

  /* ------------------------------------------------------ sources/accounts */

  sources: async (): Promise<SourcesResponse> => {
    const raw = await guarded(() =>
      requireClient().get<SourcesResponse | { sources?: unknown }>(`${API}/sources`),
    );
    return { sources: normalizeSources(raw) };
  },

  accounts: async (): Promise<AccountsResponse> => {
    const raw = await guarded(() =>
      requireClient().get<AccountsResponse | { accounts?: unknown }>(`${API}/accounts`),
    );
    return { accounts: normalizeAccounts(raw) };
  },

  createAccount: async (body: AccountCreate): Promise<BridgeAccount> => {
    const raw = await guarded(() =>
      requireClient().post<BridgeAccount | { account?: BridgeAccount }>(
        `${API}/accounts`,
        body,
        { timeoutMs: 60_000 },
      ),
    );
    const account = normalizeAccounts([(raw as { account?: BridgeAccount }).account ?? raw])[0];
    if (!account) throw new ApiError(500, "invalid_response", "Account response was invalid");
    return account;
  },

  patchAccount: async (id: string, body: AccountPatch): Promise<BridgeAccount> => {
    const raw = await guarded(() =>
      requireClient().patch<BridgeAccount | { account?: BridgeAccount }>(
        `${API}/accounts/${encodeURIComponent(id)}`,
        body,
      ),
    );
    const account = normalizeAccounts([(raw as { account?: BridgeAccount }).account ?? raw])[0];
    if (!account) throw new ApiError(500, "invalid_response", "Account response was invalid");
    return account;
  },

  deleteAccount: (id: string): Promise<OkResponse> =>
    guarded(() =>
      requireClient().delete<OkResponse>(`${API}/accounts/${encodeURIComponent(id)}`),
    ),

  startAccount: (id: string): Promise<BridgeAccount | null> =>
    accountAction(id, "start"),

  stopAccount: (id: string): Promise<BridgeAccount | null> =>
    accountAction(id, "stop"),

  logoutAccount: (id: string): Promise<BridgeAccount | null> =>
    accountAction(id, "logout"),

  /** Start an interactive login; 409 `login_not_supported` when N/A. */
  startAccountLogin: async (id: string): Promise<AccountLoginResult> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(id)}/login/start`,
        {},
        { timeoutMs: 60_000 },
      ),
    );
    return normalizeLoginResult(raw);
  },

  /** Exact body for `POST /accounts/{id}/login/verify`; server budget is 75 s. */
  verifyAccountLogin: async (
    id: string,
    body: AccountLoginVerifyRequest,
  ): Promise<AccountLoginResult> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(id)}/login/verify`,
        body,
        { timeoutMs: ACCOUNT_LOGIN_VERIFY_TIMEOUT_MS },
      ),
    );
    return normalizeLoginResult(raw);
  },

  /**
   * Start a QR sign-in (Discord's remote auth). The account must exist first;
   * the QR is created for that account, not for a person. Sources without a QR
   * flow answer 409 instead of a code.
   */
  startAccountLoginQr: async (id: string): Promise<AccountQrStart> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(id)}/login/qr`,
        {},
      ),
    );
    return normalizeQrStart(raw);
  },

  /** Poll a pending QR sign-in. Cheap by design; the sheet calls it every 2 s. */
  accountLoginQr: async (id: string): Promise<AccountQrStatus> => {
    const raw = await guarded(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(id)}/login/qr`,
      ),
    );
    return normalizeQrStatus(raw);
  },

  /* ------------------------------------------------------- polls/threads */

  createPoll: async (chatId: string, body: PollCreate): Promise<BetaMessage> => {
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/chats/${encodeURIComponent(chatId)}/polls`,
        body,
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  /** The server returns the updated Poll, not a Message. */
  votePoll: async (messageId: string, optionIds: string[]): Promise<Poll> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/messages/${encodeURIComponent(messageId)}/vote`,
        { option_ids: optionIds },
      ),
    );
    const poll = pollFromResponse(raw);
    if (!poll) throw new ApiError(500, "invalid_response", "Vote response was invalid");
    return poll;
  },

  /** The server returns the updated Poll, not a Message. */
  closePoll: async (messageId: string): Promise<Poll> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(
        `${API}/messages/${encodeURIComponent(messageId)}/poll/close`,
      ),
    );
    const poll = pollFromResponse(raw);
    if (!poll) throw new ApiError(500, "invalid_response", "Poll response was invalid");
    return poll;
  },

  poll: async (messageId: string): Promise<Poll | null> => {
    const raw = await guarded(() =>
      requireClient().get<Poll | { poll?: unknown }>(
        `${API}/messages/${encodeURIComponent(messageId)}/poll`,
      ),
    );
    const candidate =
      raw && typeof raw === "object" && "poll" in raw
        ? (raw as { poll?: unknown }).poll
        : raw;
    return normalizePoll(candidate);
  },

  /**
   * Reactions use the public beta contract: POST /messages/:id/react with
   * `{emoji}` to toggle and `{emoji, remove: true}` to remove. Older servers
   * answer 404/405 and the UI reports that honestly instead of pretending the
   * reaction was sent.
   */
  react: async (messageId: string, emoji: string): Promise<BetaMessage> => {
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/react`,
        { emoji },
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  unreact: async (messageId: string, emoji: string): Promise<BetaMessage> => {
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/react`,
        { emoji, remove: true },
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  /** Saved messages are local; starring never touches the source network. */
  setStarred: async (
    messageId: string,
    starred: boolean,
  ): Promise<BetaMessage> => {
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/star`,
        { starred },
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  /**
   * Pin a message to the top of its chat (WhatsApp only). The server enforces
   * the three-pin limit per chat and the allowed durations; `pinned: false`
   * unpins through the same route.
   */
  pinMessage: async (
    messageId: string,
    options: { pinned?: boolean; durationSeconds?: number } = {},
  ): Promise<BetaMessage> => {
    const pinned = options.pinned ?? true;
    const durationSeconds = options.durationSeconds ?? 604_800;
    const raw = await guarded(() =>
      requireClient().post<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/pin`,
        pinned ? { pinned: true, duration_seconds: durationSeconds } : { pinned: false },
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  /** Unpin a message through the DELETE alias of the pin route. */
  unpinMessage: async (messageId: string): Promise<BetaMessage> => {
    const raw = await guarded(() =>
      requireClient().delete<Message>(
        `${API}/messages/${encodeURIComponent(messageId)}/pin`,
      ),
    );
    return normalizeMessage(messageEnvelope(raw)) ?? (raw as BetaMessage);
  },

  savedMessages: async (
    limit = 100,
    offset = 0,
  ): Promise<{
    messages: BetaMessage[];
    has_more: boolean;
    next_offset: number | null;
  }> => {
    const raw = await guarded(() =>
      requireClient().get<{
        messages?: unknown[];
        has_more?: unknown;
        next_offset?: unknown;
      }>(`${API}/messages/starred?limit=${limit}&offset=${offset}`),
    );
    const list = Array.isArray(raw.messages) ? raw.messages : [];
    return {
      messages: list
        .map((item) => normalizeMessage(messageEnvelope(item)))
        .filter((item): item is BetaMessage => item !== null),
      has_more: raw.has_more === true,
      next_offset:
        typeof raw.next_offset === "number" && Number.isFinite(raw.next_offset)
          ? raw.next_offset
          : null,
    };
  },

  /* ------------------------------------------------------------------ rules */

  rules: async (): Promise<Rule[]> => {
    const raw = await guarded(() =>
      requireClient().get<RulesResponse>(`${API}/rules`),
    );
    return Array.isArray(raw.rules) ? raw.rules : [];
  },

  createRule: (body: RuleInput): Promise<Rule> =>
    guarded(() => requireClient().post<Rule>(`${API}/rules`, body)),

  updateRule: (id: string, body: RulePatch): Promise<Rule> =>
    guarded(() =>
      requireClient().patch<Rule>(
        `${API}/rules/${encodeURIComponent(id)}`,
        body,
      ),
    ),

  setRuleEnabled: (id: string, enabled: boolean): Promise<Rule> => {
    const body: EnableRuleRequest = { enabled };
    return guarded(() =>
      requireClient().post<Rule>(
        `${API}/rules/${encodeURIComponent(id)}/enable`,
        body,
      ),
    );
  },

  deleteRule: (id: string): Promise<void> =>
    guarded(() =>
      requireClient().delete<void>(`${API}/rules/${encodeURIComponent(id)}`),
    ),

  reorderRules: (ids: string[]): Promise<OkResponse> => {
    const body: ReorderRulesRequest = { ids };
    return guarded(() =>
      requireClient().post<OkResponse>(`${API}/rules/reorder`, body),
    );
  },

  previewRule: (body: RulePreviewRequest): Promise<RulePreviewResponse> =>
    guarded(() =>
      requireClient().post<RulePreviewResponse>(`${API}/rules/preview`, body),
    ),

  ruleRuns: async (id: string, limit = 25): Promise<RuleRun[]> => {
    const raw = await guarded(() =>
      requireClient().get<RuleRunsResponse>(
        `${API}/rules/${encodeURIComponent(id)}/runs`,
        { query: { limit: String(limit) } },
      ),
    );
    return Array.isArray(raw.runs) ? raw.runs : [];
  },

  /* --------------------------------------------------------------- WhatsApp */

  whatsappStatus: (): Promise<WhatsAppStatus> =>
    guarded(() => requireClient().get<WhatsAppStatus>(`${API}/whatsapp/status`)),

  /**
   * Recover the current pairing state/code after mount, resume, reconnect or
   * reload. A pairing code is short-lived and arrives over the WebSocket as a
   * hint; this REST read is the source of truth when that event was missed.
   * Older servers without the route fail normally and callers fall back to
   * the status + WebSocket path.
   */
  whatsappPairing: async (): Promise<PairingSnapshot | null> => {
    try {
      const raw = await guarded(() =>
        requireClient().get<unknown>(`${API}/whatsapp/pairing`),
      );
      return normalizePairingSnapshot(raw);
    } catch (cause) {
      if (isMissingPairingRoute(cause)) return null;
      throw cause;
    }
  },

  /**
   * Ask the server to replay the stored pairing state/code over the WebSocket
   * (`POST /whatsapp/pairing/subscribe`) after a reconnect or foreground.
   */
  subscribeWhatsAppPairing: async (): Promise<PairingSnapshot | null> => {
    try {
      const raw = await guarded(() =>
        requireClient().post<unknown>(`${API}/whatsapp/pairing/subscribe`, {}),
      );
      return normalizePairingSnapshot(raw);
    } catch (cause) {
      if (isMissingPairingRoute(cause)) return null;
      throw cause;
    }
  },

  /**
   * Start the WhatsApp session. With `phoneNumber`, the bridge asks WhatsApp
   * for a pairing code; it arrives over the WebSocket as
   * `whatsapp.pairing_code`, because a code is short-lived and must not be
   * persisted with the account.
   */
  startWhatsApp: async (request?: {
    phoneNumber?: string;
    restart?: boolean;
    replace?: boolean;
  }): Promise<WhatsAppStatus> => {
    const answer = await guarded(() =>
      requireClient().post<{ status: WhatsAppStatus }>(
        `${API}/whatsapp/session`,
        request === undefined
          ? undefined
          : {
              ...(request.phoneNumber === undefined
                ? {}
                : { phone_number: request.phoneNumber }),
              ...(request.restart ? { restart: true } : {}),
              ...(request.replace ? { replace: true } : {}),
            },
      ),
    );
    return answer.status;
  },

  /**
   * Explicit New code / Refresh action (`POST /whatsapp/pairing/refresh`).
   * Unlike an automatic timer this only runs when the person asks for a fresh
   * code; it replaces the old unfinished socket instead of silently wiping a
   * still-valid code. Older servers fall back to starting a fresh session.
   */
  refreshWhatsAppPairing: async (request?: {
    phoneNumber?: string;
    replace?: boolean;
  }): Promise<PairingSnapshot> => {
    const digits =
      request?.phoneNumber === undefined
        ? null
        : request.phoneNumber.replace(/\D/g, "") || null;
    const body: Record<string, unknown> = {};
    if (digits) body.phone_number = digits;
    if (request?.replace) body.replace = true;
    try {
      const raw = await guarded(() =>
        requireClient().post<unknown>(
          `${API}/whatsapp/pairing/refresh`,
          Object.keys(body).length > 0 ? body : undefined,
        ),
      );
      return normalizePairingSnapshot(raw);
    } catch (cause) {
      if (!isMissingPairingRoute(cause)) throw cause;
      const status = await api.startWhatsApp({
        ...(digits ? { phoneNumber: digits } : {}),
        restart: true,
      });
      return normalizePairingSnapshot({ status });
    }
  },

  /**
   * Abandon a pairing attempt. The phone-number flow holds the bridge in
   * "attempting registration" until its socket dies, so leaving the screen has
   * to say stop. A connected account is never touched (unlink has its own
   * call).
   */
  stopWhatsApp: async (): Promise<WhatsAppStatus> => {
    const answer = await guarded(() =>
      requireClient().post<{ status: WhatsAppStatus }>(`${API}/whatsapp/stop`),
    );
    return answer.status;
  },

  /**
   * Unlink WhatsApp. The server answers `{ok, pairing}` (idle), not a status;
   * normalize it into a disconnected snapshot so callers never inject a
   * malformed object into the realtime status cache.
   */
  logoutWhatsApp: async (): Promise<PairingSnapshot> => {
    const raw = await guarded(() =>
      requireClient().post<unknown>(`${API}/whatsapp/logout`),
    );
    const snapshot = normalizePairingSnapshot(raw);
    if (snapshot.status !== null) return snapshot;
    return {
      ...snapshot,
      status: {
        state: "disconnected",
        connected: false,
        phone_number: null,
        last_error: null,
        last_error_code: "logged_out",
        updated_at: new Date().toISOString(),
      } as WhatsAppStatus,
      phase: snapshot.phase ?? "idle",
      statusSynthesized: true,
    };
  },

  /* ------------------------------------------------------------------- SMS */

  /**
   * Register this Android phone as the account's SMS gateway. The server
   * rotates/revokes an older device token, so the answer is written to the
   * native module immediately (it never lives in JS storage).
   */
  registerSmsDevice: (body: {
    device_id: string;
    label?: string;
  }): Promise<SmsDeviceRegistration> =>
    guarded(() =>
      requireClient().post<SmsDeviceRegistration>(`${API}/sms/devices`, body),
    ),

  /** Whether the account has an SMS gateway, and when it was last seen. */
  getSmsStatus: (): Promise<SmsStatus> =>
    guarded(() => requireClient().get<SmsStatus>(`${API}/sms/status`)),

  revokeSmsDevice: (deviceId: string): Promise<OkResponse> =>
    guarded(() =>
      requireClient().post<OkResponse>(`${API}/sms/devices/revoke`, {
        device_id: deviceId,
      }),
    ),

  /** Open (or reuse) the SMS conversation with an E.164 phone number. */
  createSmsChat: async (phone: string): Promise<BetaChat> => {
    const raw = await guarded(() =>
      requireClient().post<Chat | { chat?: Chat }>(`${API}/sms/chats`, {
        phone,
      }),
    );
    const chat = normalizeChat(
      (raw as { chat?: Chat }).chat ?? (raw as Chat),
    );
    if (!chat) {
      throw new ApiError(500, "invalid_response", "SMS chat response was invalid");
    }
    return chat;
  },

  /* ------------------------------------------------- experimental Instagram */

  /**
   * Read-only Instagram feed page. The server owns the session cookies and
   * returns media URLs directly, so the client only normalizes the envelope.
   */
  instagramFeed: async (
    accountId: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<InstagramFeedPage> => {
    const page = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/feed`,
        {
          query: cursor ? { cursor } : undefined,
          ...(signal ? { signal } : {}),
        },
      ),
    );
    return absolutizeInstagramFeedPage(
      normalizeInstagramFeedPage(page),
      getApiBaseUrl(),
    );
  },

  instagramReels: async (
    accountId: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<InstagramReelsPage> => {
    const page = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/reels`,
        {
          query: cursor ? { cursor } : undefined,
          ...(signal ? { signal } : {}),
        },
      ),
    );
    return absolutizeInstagramReelsPage(
      normalizeInstagramReelsPage(page),
      getApiBaseUrl(),
    );
  },

  /**
   * Read-only Instagram Stories tray. The server returns normalized tray
   * entries whose media URLs point at Instagram's CDN. Items with an empty
   * `items` array (fallback unavailable) are hidden by the normalizer.
   */
  instagramStories: async (
    accountId: string,
    signal?: AbortSignal,
  ): Promise<InstagramStoriesPage> => {
    const page = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/stories`,
        signal ? { signal } : undefined,
      ),
    );
    return normalizeInstagramStoriesPage(page);
  },

  /**
   * Resolve one shared Instagram reel/post URL to a playable media item. The
   * CDN URLs expire, so this is called on tap, never while rendering.
   */
  instagramMedia: async (
    url: string,
    accountId?: string | null,
    signal?: AbortSignal,
  ): Promise<InlineInstagramMedia> => {
    if (!accountId) {
      throw new ApiError(
        409,
        "instagram_account_missing",
        translateCurrent("reels.unavailable"),
      );
    }
    const raw = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media`,
        {
          query: { url },
          ...(signal ? { signal } : {}),
        },
      ),
    );
    const media = normalizeInstagramMediaResponse(raw);
    if (!media) {
      throw new ApiError(
        404,
        "instagram_media_not_playable",
        translateCurrent("reels.unavailable"),
      );
    }
    return media;
  },

  /**
   * Like or unlike one Instagram feed/reel post. The bridge accepts the
   * media pk, full `pk_authorid` id or a URL shortcode as `media_id`.
   */
  instagramMediaLike: async (
    accountId: string,
    mediaId: string,
    liked = true,
  ): Promise<InstagramMediaLikeResult> => {
    if (!accountId) {
      throw new ApiError(
        409,
        "instagram_account_missing",
        translateCurrent("reels.unavailable"),
      );
    }
    const raw = await guardedInstagram(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media/like`,
        { media_id: mediaId, liked },
      ),
    );
    const record =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const resolvedId =
      record && typeof record.media_id === "string" && record.media_id.trim()
        ? record.media_id.trim()
        : mediaId;
    const resolvedLiked =
      record && typeof record.liked === "boolean" ? record.liked : liked;
    return {
      status: "ok",
      mediaId: resolvedId,
      liked: resolvedLiked,
    };
  },

  /** One page of top-level comments on an Instagram post or reel. */
  instagramComments: async (
    accountId: string,
    mediaId: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<InstagramCommentsPage> => {
    const raw = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media/comments`,
        {
          query: { media_id: mediaId, ...(cursor ? { cursor } : {}) },
          ...(signal ? { signal } : {}),
        },
      ),
    );
    return normalizeInstagramCommentsPage(raw);
  },

  /** One page of replies below a top-level comment. */
  instagramCommentReplies: async (
    accountId: string,
    mediaId: string,
    commentId: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<InstagramCommentsPage> => {
    const raw = await guardedInstagram(() =>
      requireClient().get<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media/comments/replies`,
        {
          query: {
            media_id: mediaId,
            comment_id: commentId,
            ...(cursor ? { cursor } : {}),
          },
          ...(signal ? { signal } : {}),
        },
      ),
    );
    return normalizeInstagramCommentsPage(raw);
  },

  /**
   * Publish a comment on Instagram. Only the Send button may call this. The
   * client never retries a POST, so one press is at most one comment. Returns
   * null when the server accepted it but sent no usable comment back.
   */
  instagramPostComment: async (
    accountId: string,
    mediaId: string,
    text: string,
    replyToCommentId?: string | null,
  ): Promise<InstagramComment | null> => {
    const raw = await guardedInstagram(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media/comments`,
        {
          media_id: mediaId,
          text,
          ...(replyToCommentId
            ? { reply_to_comment_id: replyToCommentId }
            : {}),
        },
        // The server may take up to 60 s; giving up sooner would leave the
        // person guessing whether the comment was published.
        { timeoutMs: 75_000 },
      ),
    );
    const record =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    return normalizeInstagramComment(record?.comment);
  },

  /** Tell Instagram which reels were watched (1..50 ids); best effort. */
  instagramMediaSeen: async (
    accountId: string,
    mediaIds: readonly string[],
  ): Promise<void> => {
    await guardedInstagram(() =>
      requireClient().post<unknown>(
        `${API}/accounts/${encodeURIComponent(accountId)}/instagram/media/seen`,
        { media_ids: mediaIds },
      ),
    );
  },

  /* -------------------------------------------------------------- TikTok feed */

  /**
   * Resolve one curated public TikTok video URL through the server-side oEmbed
   * proxy. The server validates the host/path allowlist, caches results for
   * 15 minutes and maps upstream failures to 400/404/429/502. Errors are
   * normalized to stable contract codes; auth/session handling stays in
   * `guarded`.
   */
  tiktokOembed: async (
    url: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<TikTokOEmbedResponse> => {
    const clean = typeof url === "string" ? url.trim() : "";
    if (!clean) {
      throw new ApiError(
        400,
        "invalid_request",
        translateCurrent("experimental.actions.errorFailed"),
      );
    }
    let raw: unknown;
    try {
      raw = await guarded(() =>
        requireClient().get<unknown>(`${API}/tiktok/oembed`, {
          query: { url: clean },
          retries: 0,
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      );
    } catch (cause) {
      if (isApiError(cause)) {
        const code = tiktokOEmbedErrorCode(cause.status, cause.code);
        if (code !== cause.code) {
          throw new ApiError(cause.status, code, cause.message, cause.body);
        }
      }
      throw cause;
    }
    const response = normalizeTikTokOEmbedResponse(raw);
    if (!response) {
      throw new ApiError(
        500,
        "invalid_response",
        translateCurrent("experimental.actions.errorFailed"),
      );
    }
    return response;
  },

  /* ------------------------------------------ Google Drive encrypted backup */

  driveBackupStatus: (signal?: AbortSignal): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().get<unknown>(
        `${API}/backup/drive/status`,
        signal ? { signal } : {},
      );
      return driveStatusOrThrow(raw);
    }),

  /**
   * `allowOther` links a Google account without the files that are only on
   * Drive; they count as lost until the first account is back.
   */
  driveBackupConnect: async (
    returnTo?: string,
    allowOther = false,
  ): Promise<DriveConnectResponse> => {
    const body: DriveConnectRequest & { allow_other_account?: boolean } = {
      ...(returnTo ? { return_to: returnTo } : {}),
      ...(allowOther ? { allow_other_account: true } : {}),
    };
    const raw = await guarded(() =>
      requireClient().post<DriveConnectResponse>(
        `${API}/backup/drive/connect`,
        body,
      ),
    );
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof raw.auth_url !== "string" ||
      !raw.auth_url.trim()
    ) {
      throw new ApiError(
        500,
        "invalid_response",
        "Google Drive connection response was invalid",
      );
    }
    return raw;
  },

  /**
   * `removeFiles` also deletes the copies on Drive, in the background.
   * `discardOffloaded` gives up files that are only there.
   */
  driveBackupDisconnect: (
    removeFiles = false,
    discardOffloaded = false,
  ): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().post<unknown>(
        `${API}/backup/drive/disconnect`,
        {
          remove_files: removeFiles,
          ...(discardOffloaded ? { discard_offloaded: true } : {}),
        },
      );
      return driveStatusOrThrow(raw);
    }),

  /** Bring all files that are only on Drive back to the server. */
  driveFetchBack: (
    options: { disconnect?: boolean; removeFiles?: boolean } = {},
  ): Promise<DriveStatus> =>
    guarded(async () =>
      driveStatusOrThrow(
        await requireClient().post<unknown>(
          `${API}/backup/drive/offload/fetch-back`,
          {
            disconnect: options.disconnect === true,
            remove_files: options.removeFiles === true,
          },
        ),
      ),
    ),

  driveOffloadAction: (
    action: "resume" | "fetch-back/cancel",
  ): Promise<DriveStatus> =>
    guarded(async () =>
      driveStatusOrThrow(
        await requireClient().post<unknown>(
          `${API}/backup/drive/offload/${action}`,
        ),
      ),
    ),

  driveBackupRun: (): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().post<unknown>(
        `${API}/backup/drive/run`,
      );
      return driveStatusOrThrow(raw);
    }),

  driveBackupList: (
    signal?: AbortSignal,
  ): Promise<DriveBackupList> =>
    guarded(async () => {
      const raw = await requireClient().get<unknown>(
        `${API}/backup/drive/backups`,
        signal ? { signal } : {},
      );
      const list = normalizeDriveBackupList(raw);
      if (!list) {
        throw new ApiError(
          500,
          "invalid_response",
          "Google Drive backup list response was invalid",
        );
      }
      return list;
    }),

  driveBackupUpdateSettings: (
    patch: DriveSettingsUpdate,
  ): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().patch<unknown>(
        `${API}/backup/drive/settings`,
        patch,
      );
      return driveStatusOrThrow(raw);
    }),

  driveMediaAction: (
    action: "pause" | "resume" | "retry",
  ): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().post<unknown>(
        `${API}/backup/drive/media/${action}`,
      );
      return driveStatusOrThrow(raw);
    }),

  driveMediaErrors: (signal?: AbortSignal): Promise<DriveFileError[]> =>
    guarded(async () =>
      parseDriveFileErrors(
        await requireClient().get<unknown>(
          `${API}/backup/drive/media/errors`,
          signal ? { signal } : {},
        ),
      ),
    ),

  /** "Not now" on the chat list card; the server remembers it for good. */
  driveBackupDismissPrompt: (): Promise<DriveStatus> =>
    guarded(async () => {
      const raw = await requireClient().post<unknown>(
        `${API}/backup/drive/prompt/dismiss`,
      );
      return driveStatusOrThrow(raw);
    }),

  /* --------------------------------------------- legacy server backups */

  /** Legacy archive on the server; backups now live only in Google Drive. */
  getServerBackupStatus: (
    signal?: AbortSignal,
  ): Promise<ServerBackupStatus> =>
    guarded(async () =>
      serverBackupStatusOrThrow(
        await requireClient().get<unknown>(
          `${API}/backup/server/status`,
          signal ? { signal } : {},
        ),
      ),
    ),

  moveServerBackups: (): Promise<MoveServerBackupsResult> =>
    guarded(async () => {
      const result = normalizeMoveServerBackupsResult(
        await requireClient().post<unknown>(`${API}/backup/server/move`),
      );
      if (!result) {
        throw new ApiError(
          500,
          "invalid_response",
          "Server backup move response was invalid",
        );
      }
      return result;
    }),

  deleteServerBackups: (): Promise<DeleteServerBackupsResult> =>
    guarded(async () => {
      const result = normalizeDeleteServerBackupsResult(
        await requireClient().post<unknown>(
          `${API}/backup/server/delete`,
          { confirm: true },
        ),
      );
      if (!result) {
        throw new ApiError(
          500,
          "invalid_response",
          "Server backup delete response was invalid",
        );
      }
      return result;
    }),

  driveRestoreBackups: (signal?: AbortSignal): Promise<RestoreBackupList> =>
    guarded(async () => {
      const list = parseRestoreBackups(
        await requireClient().get<unknown>(
          `${API}/backup/drive/restore/backups`,
          signal ? { signal } : {},
        ),
      );
      if (!list) {
        throw new ApiError(
          500,
          "invalid_response",
          "Backup list response was invalid",
        );
      }
      return list;
    }),

  /** Null when nothing was ever restored. Works with a locked vault. */
  driveRestoreStatus: (): Promise<RestoreStatus | null> =>
    guarded(async () =>
      restoreStatusOrThrow(
        await requireClient().get<unknown>(
          `${API}/backup/drive/restore/status`,
        ),
      ),
    ),

  driveRestoreStart: (body: {
    backup_id: string;
    dek_b64: string;
    vault: EncryptedVault;
    replace_existing: boolean;
  }): Promise<RestoreStatus | null> =>
    guarded(async () =>
      restoreStatusOrThrow(
        await requireClient().post<unknown>(
          `${API}/backup/drive/restore/start`,
          body,
        ),
      ),
    ),

  driveRestoreAction: (
    action: "cancel" | "retry",
  ): Promise<RestoreStatus | null> =>
    guarded(async () =>
      restoreStatusOrThrow(
        await requireClient().post<unknown>(
          `${API}/backup/drive/restore/${action}`,
        ),
      ),
    ),

  /* ----------------------------------------------------------- bootstrap/sync */

  bootstrap: (): Promise<BootstrapPayload> =>
    guarded(() =>
      requireClient().get<BootstrapPayload>(`${API}/bootstrap`, {
        query: bootstrapQuery(),
      }),
    ),

  sync: (since: string): Promise<SyncPayload> =>
    guarded(() =>
      requireClient().get<SyncPayload>(`${API}/sync`, {
        query: syncQuery(since),
      }),
    ),
};
