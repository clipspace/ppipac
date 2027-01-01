import type { ViewerPhoto } from "@/lib/avatar-viewer";
import {
  API_BASE_PATH,
  type AuthResponse,
  type Chat,
  type ChatMediaFilter,
  type ChatMediaPage,
  type ChatMediaQuery,
  type ChatParticipant,
  type ChatParticipantsResponse,
  type ChatsResponse,
  type DirectorySearchResponse,
  type DirectStartRequest,
  type DirectStartResponse,
  type DriveBackupList,
  type DriveConnectRequest,
  type DriveConnectResponse,
  type ErrorEnvelope,
  type Health,
  type InstancePatch,
  type InstanceResponse,
  type LeaveChatResponse,
  type LockResponse,
  type LoginRequest,
  type LoginResponse,
  type MarkAllReadRequest,
  type MarkAllReadResponse,
  type MediaKind,
  type MediaRef,
  type MediaResponse,
  type Message,
  type MessageContext,
  type MessageCreate,
  type MessageListQuery,
  type MessagePage,
  type MessagePatch,
  type OkResponse,
  type OpenDirectChatFromMessageRequest,
  type PatchChatResponse,
  type SyncResponse,
  type PreferencePatch,
  type UserPreferences,
  type EnableRuleRequest,
  type RegisterRequest,
  type ReorderRulesRequest,
  type Rule,
  type RuleInput,
  type RulePatch,
  type RulePreviewRequest,
  type RulePreviewResponse,
  type RuleRun,
  type RuleRunsResponse,
  type RulesResponse,
  type SavedMessages,
  type SearchQuery,
  type SearchResponse,
  type Reminder,
  type RemindersResponse,
  type ScheduledMessage,
  type ScheduledMessagesResponse,
  type EncryptedVault,
  type SessionResponse,
  type SetupRequest,
  type UnlockRequest,
  type UnlockResponse,
  type UpdateProfileResponse,
  type UsernameCheckRequest,
  type UsernameCheckResponse,
  type Vault,
  type ViewedResponse,
  type WhatsAppContactsResponse,
  type WhatsAppStatus,
} from "@ppipac/contracts";

import {
  normalizeDirectorySearchResponse,
  normalizeDirectStartResponse,
} from "@/lib/new-chat";
import {
  unwrapAccount,
  unwrapMessage,
  unwrapSources,
  type AccountLoginQrStart,
  type AccountLoginQrState,
  type AccountLoginQrStatus,
  type AccountLoginResult,
  type AccountLoginState,
  type AccountLoginVerifyRequest,
  type BetaMessage,
  type BetaMessageCreate,
  type BridgeAccount,
  type ChatActionPatch,
  type ChatGroupSettingsPatch,
  type ChatGroupState,
  type CreateAccountRequest,
  type GroupParticipantAction,
  type Poll,
  type PollCreateRequest,
  type SourceDefinition,
  type SourceId,
  type UpdateAccountRequest,
  type VoteRequest,
} from "@/lib/beta";
import {
  normalizeChatGroupState,
  trustedSnapchatLoginUrl,
} from "@/lib/beta";
import {
  normalizePoll,
  pollFromResponse,
} from "@/lib/polls";
import {
  parseDriveFileErrors,
  parseDriveStatusExtras,
  type DriveFileError,
  type DriveSettingsUpdate,
  type DriveStatus,
} from "@/lib/drive-media";
import {
  parseRestoreBackups,
  parseRestoreStatus,
  type RestoreBackupList,
  type RestoreStatus,
} from "@/lib/drive-restore";
import {
  parseServerBackupDeleteResult,
  parseServerBackupMoveResult,
  parseServerBackupStatus,
  type ServerBackupDeleteResult,
  type ServerBackupMoveResult,
  type ServerBackupStatus,
} from "@/lib/server-backup";
import { sanitizeWaveformPeaks } from "@/lib/recorder";
import { parseTranscriptResponse, type MessageTranscript } from "@/lib/media";
import {
  ENCRYPTED_STORAGE_REQUIRED_MESSAGE,
  isPlainStorageCode,
  payloadHasPlainStorage,
} from "@/lib/storage-mode";

/**
 * API origin. Empty means "same origin as the web app", which is how a
 * deployed instance is served (Caddy proxies `/api/*` to the Rust server).
 * Set `NEXT_PUBLIC_API_URL` only when the API lives on a different origin
 * (for example the Next.js dev server on :3000 and the server on :8080).
 */
export const API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_URL ?? ""
).replace(/\/+$/, "");

export const API_BASE = `${API_ORIGIN}${API_BASE_PATH}`;

export type ApiErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "bad_request"
  | "locked"
  | "gone"
  | "payload_too_large"
  | "bridge_unavailable"
  | "unsupported"
  | "server_unreachable"
  | "internal_error"
  | "unknown";

const STATUS_KIND: Record<number, ApiErrorKind> = {
  0: "server_unreachable",
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  405: "unsupported",
  409: "conflict",
  410: "gone",
  413: "payload_too_large",
  423: "locked",
  500: "internal_error",
  501: "unsupported",
  502: "bridge_unavailable",
  503: "server_unreachable",
  504: "server_unreachable",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly kind: ApiErrorKind;
  readonly requestId: string | null;
  readonly details: Record<string, unknown> | null;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string | null = null,
    details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.kind = STATUS_KIND[status] ?? "unknown";
    this.requestId = requestId;
    this.details = details;
  }

  /** A short line suitable for inline UI copy. */
  get displayMessage(): string {
    if (isPlainStorageCode(this.code)) {
      return ENCRYPTED_STORAGE_REQUIRED_MESSAGE;
    }
    if (this.code === "unsupported_capability") {
      return "This source does not support that action.";
    }
    if (this.code === "account_not_found") {
      return "That account is no longer connected.";
    }
    if (this.code === "poll_closed") {
      return "This poll is closed.";
    }
    if (this.code === "already_voted") {
      return "You have already voted in this poll.";
    }
    if (this.code === "index_building") {
      return "Search is still indexing. Try again in a moment.";
    }
    if (this.code === "login_not_supported") {
      return "This source signs in directly and has no login code. Connect it again with the right credentials.";
    }
    if (this.code === "media_restoring") {
      return "This media is still being restored. Try again in a moment.";
    }
    if (this.code === "media_missing" || this.code === "media_lost") {
      return "This media is no longer available.";
    }
    if (this.code === "media_damaged") {
      return "This media file is damaged.";
    }
    if (this.code === "media_drive_unreachable") {
      return "Google Drive is not responding. Try again.";
    }
    if (this.code === "media_drive_access") {
      return "Connect Google Drive again to open this file.";
    }
    if (this.code === "pin_limit") {
      return "This chat already has 3 pinned messages.";
    }
    if (this.code === "rate_limited") {
      return "Too many requests. Try again in a moment.";
    }
    switch (this.kind) {
      case "unauthorized":
        return "Your session has ended. Sign in again.";
      case "forbidden":
        return this.message || "This action is not allowed on this account.";
      case "not_found":
        return "That item is no longer here.";
      case "conflict":
        return this.message || "That value is already taken.";
      case "bad_request":
        return this.message || "The request was not valid.";
      case "locked":
        return "The vault is locked. Unlock to continue.";
      case "gone":
        return "This view-once media has already been opened.";
      case "payload_too_large":
        return "That file is larger than this server accepts.";
      case "bridge_unavailable":
        return "The bridge for this source is not reachable.";
      case "unsupported":
        return "This server does not support that action yet.";
      case "server_unreachable":
        return "The server cannot be reached. Check that it is running.";
      case "internal_error":
        return "The server could not complete that request.";
      default:
        return this.message || "The request failed.";
    }
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Stable server error code for a failed API call, if it came from the API. */
export function apiErrorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

export function errorKindForStatus(status: number): ApiErrorKind {
  return STATUS_KIND[status] ?? "unknown";
}

interface ApiHooks {
  getToken: () => string | null;
  onUnauthorized: (() => void) | null;
  onLocked: (() => void) | null;
}

const hooks: ApiHooks = {
  getToken: () => null,
  onUnauthorized: null,
  onLocked: null,
};

let moduleToken: string | null = null;

/** Called by the auth provider so non-React helpers can authenticate. */
export function configureApi(next: Partial<ApiHooks>): void {
  if (next.getToken) hooks.getToken = next.getToken;
  if ("onUnauthorized" in next) hooks.onUnauthorized = next.onUnauthorized ?? null;
  if ("onLocked" in next) hooks.onLocked = next.onLocked ?? null;
}

export function setApiToken(token: string | null): void {
  moduleToken = token;
}

function authToken(): string | null {
  return moduleToken ?? hooks.getToken();
}

function notifyStatus(status: number): void {
  if (status === 401) hooks.onUnauthorized?.();
  if (status === 423) hooks.onLocked?.();
}

const SEND_TIMEOUT_MS = 60_000;
/** Lock/logout must never hold the browser forever on a stuck server. */
const AUTH_TIMEOUT_MS = 5_000;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
  /** Do not run the global 401/423 side effects. Login uses this. */
  quiet?: boolean;
  /** Give up on a server that accepted the request but never answers. */
  timeoutMs?: number;
  /** Explicit session token, for calls that outlive local token clearing. */
  token?: string;
}

async function parseError(
  response: Response,
): Promise<{
  code: string;
  message: string;
  details: Record<string, unknown> | null;
}> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "error" in data) {
      const envelope = data as {
        error?: ErrorEnvelope["error"] & { details?: Record<string, unknown> };
      };
      return {
        code: envelope.error?.code ?? "unknown",
        message: envelope.error?.message ?? response.statusText,
        details: envelope.error?.details ?? null,
      };
    }
  } catch {
    // Fall through to the status text.
  }
  return {
    code: `http_${response.status}`,
    message: response.statusText,
    details: null,
  };
}

function invalidResponse(): ApiError {
  return new ApiError(500, "invalid_response", "The response was not valid");
}

/** Every WhatsApp start/stop/logout shape wraps status in `{ status }`. */
function unwrapWhatsAppStatus(value: unknown): WhatsAppStatus | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.state === "string") {
    return value as WhatsAppStatus;
  }
  const nested = record.status;
  if (
    nested &&
    typeof nested === "object" &&
    typeof (nested as { state?: unknown }).state === "string"
  ) {
    return nested as WhatsAppStatus;
  }
  return null;
}

function disconnectedWhatsAppStatus(): WhatsAppStatus {
  return {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    last_error_code: "logged_out",
    updated_at: new Date().toISOString(),
  };
}

function requireWhatsAppStatus(value: unknown): WhatsAppStatus {
  const status = unwrapWhatsAppStatus(value);
  if (!status) throw invalidResponse();
  return status;
}

function requireChatGroupState(value: unknown): ChatGroupState {
  const state = normalizeChatGroupState(value);
  if (!state) throw invalidResponse();
  return state;
}

function restoreStatus(raw: unknown): RestoreStatus | null {
  const restore = parseRestoreStatus(raw);
  if (restore === undefined) throw invalidResponse();
  return restore;
}

/** Drops malformed optional fields; an older server simply sends none. */
function driveStatus(raw: DriveStatus): DriveStatus {
  const {
    media_enabled: _enabled,
    prompt_dismissed: _dismissed,
    disconnecting: _disconnecting,
    media: _media,
    ...base
  } = raw;
  return { ...base, ...parseDriveStatusExtras(raw) };
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { timeoutMs, ...rest } = options;
  if (timeoutMs === undefined) return requestOnce<T>(path, rest);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError(0, "timeout", "The ppipac server did not answer in time."));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      requestOnce<T>(path, { ...rest, signal: controller.signal }),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function requestOnce<T>(
  path: string,
  options: Omit<RequestOptions, "timeoutMs">,
): Promise<T> {
  const {
    method = "GET",
    body,
    auth = true,
    signal,
    quiet = false,
    token: explicitToken,
  } = options;
  const headers = new Headers({ Accept: "application/json" });
  const token = auth ? (explicitToken ?? authToken()) : null;
  if (auth && !token) {
    throw new ApiError(401, "unauthorized", "No session token");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      0,
      "server_unreachable",
      "Could not reach the ppipac server.",
    );
  }

  if (!response.ok) {
    const { code, message, details } = await parseError(response);
    if (!quiet) notifyStatus(response.status);
    throw new ApiError(response.status, code, message, null, details);
  }

  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return undefined as T;
  }
  const data: unknown = await response.json();
  // A server or account still speaking the removed plain mode must never
  // enter the client: refuse the payload before typed decoding can see it.
  if (payloadHasPlainStorage(data)) {
    throw new ApiError(
      400,
      "encrypted_storage_required",
      ENCRYPTED_STORAGE_REQUIRED_MESSAGE,
    );
  }
  return data as T;
}

/* ------------------------------------------------------------------------- */
/* Small response helpers                                                    */
/* ------------------------------------------------------------------------- */

async function accountAction(
  id: string,
  action: "start" | "stop" | "logout",
): Promise<BridgeAccount | null> {
  const response = await request<unknown>(
    `/accounts/${encodeURIComponent(id)}/${action}`,
    { method: "POST" },
  );
  return unwrapAccount(response);
}

const LOGIN_STATES: readonly AccountLoginState[] = [
  "code_sent",
  "password_required",
  "browser_required",
  "connected",
  "code_invalid",
  "error",
];

function unwrapLoginResult(value: unknown): AccountLoginResult | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const rawState = record.state;
  if (typeof rawState !== "string") return null;
  const state = (LOGIN_STATES as readonly string[]).includes(rawState)
    ? (rawState as AccountLoginState)
    : "error";
  const detail =
    typeof record.detail === "string" && record.detail.trim()
      ? record.detail
      : null;
  const loginUrl = trustedSnapchatLoginUrl(record.login_url) ?? undefined;
  const userAgent =
    typeof record.user_agent === "string" && record.user_agent.trim()
      ? record.user_agent.trim()
      : undefined;
  const cookieDomains = Array.isArray(record.cookie_domains)
    ? record.cookie_domains.filter(
        (domain): domain is string =>
          typeof domain === "string" && domain.trim().length > 0,
      )
    : undefined;
  return {
    state,
    detail,
    ...(loginUrl ? { login_url: loginUrl } : {}),
    ...(userAgent ? { user_agent: userAgent } : {}),
    ...(cookieDomains && cookieDomains.length > 0
      ? { cookie_domains: cookieDomains }
      : {}),
  };
}

function requireLoginResult(value: unknown): AccountLoginResult {
  const result = unwrapLoginResult(value);
  if (!result) {
    throw new ApiError(
      500,
      "invalid_response",
      "The login response was empty.",
    );
  }
  return result;
}

/** Start an interactive login. Returns 409 `login_not_supported` when N/A. */
export async function startAccountLogin(id: string): Promise<AccountLoginResult> {
  const response = await request<unknown>(
    `/accounts/${encodeURIComponent(id)}/login/start`,
    { method: "POST", body: {} },
  );
  return requireLoginResult(response);
}

/** Submit a login code or the two-step password. */
export async function verifyAccountLogin(
  id: string,
  body: AccountLoginVerifyRequest,
): Promise<AccountLoginResult> {
  const response = await request<unknown>(
    `/accounts/${encodeURIComponent(id)}/login/verify`,
    { method: "POST", body },
  );
  return requireLoginResult(response);
}

const LOGIN_QR_STATES: readonly AccountLoginQrState[] = [
  "pending",
  "connected",
  "expired",
  "error",
];

function loginQrState(value: unknown): AccountLoginQrState {
  return typeof value === "string" &&
    (LOGIN_QR_STATES as readonly string[]).includes(value)
    ? (value as AccountLoginQrState)
    : "error";
}

function optionalDetail(record: Record<string, unknown>): string | null {
  return typeof record.detail === "string" && record.detail.trim()
    ? record.detail
    : null;
}

/** Ask the server for a QR ticket the platform's own app can scan. */
export async function startAccountLoginQr(
  id: string,
): Promise<AccountLoginQrStart> {
  const response = await request<unknown>(
    `/accounts/${encodeURIComponent(id)}/login/qr`,
    { method: "POST", body: {} },
  );
  if (!response || typeof response !== "object") {
    throw new ApiError(500, "invalid_response", "The QR response was empty.");
  }
  const record = response as Record<string, unknown>;
  const qr = typeof record.qr === "string" && record.qr.trim() ? record.qr : null;
  const expiresIn =
    typeof record.expires_in === "number" && record.expires_in > 0
      ? record.expires_in
      : null;
  return { state: loginQrState(record.state), qr, expires_in: expiresIn };
}

/** Poll a QR ticket until the server reports it is no longer pending. */
export async function accountLoginQr(id: string): Promise<AccountLoginQrStatus> {
  const response = await request<unknown>(
    `/accounts/${encodeURIComponent(id)}/login/qr`,
    { method: "GET" },
  );
  if (!response || typeof response !== "object") {
    throw new ApiError(500, "invalid_response", "The QR response was empty.");
  }
  const record = response as Record<string, unknown>;
  return { state: loginQrState(record.state), detail: optionalDetail(record) };
}

function requireMessage(value: unknown, message: string): BetaMessage {
  const parsed = unwrapMessage(value);
  if (!parsed) throw new ApiError(500, "invalid_response", message);
  return parsed;
}

/* ------------------------------------------------------------------------- */
/* Legacy server-hosted backup (must be moved to Drive or deleted)           */
/* ------------------------------------------------------------------------- */

export async function getServerBackupStatus(
  signal?: AbortSignal,
): Promise<ServerBackupStatus> {
  const raw = await request<unknown>("/backup/server/status", { signal });
  const status = parseServerBackupStatus(raw);
  if (!status) throw invalidResponse();
  return status;
}

export async function moveServerBackups(): Promise<ServerBackupMoveResult> {
  const raw = await request<unknown>("/backup/server/move", {
    method: "POST",
  });
  const result = parseServerBackupMoveResult(raw);
  if (!result) throw invalidResponse();
  return result;
}

export async function deleteServerBackups(): Promise<ServerBackupDeleteResult> {
  const raw = await request<unknown>("/backup/server/delete", {
    method: "POST",
    body: { confirm: true },
  });
  const result = parseServerBackupDeleteResult(raw);
  if (!result) throw invalidResponse();
  return result;
}

/* ------------------------------------------------------------------------- */
/* Media upload fields                                                       */
/* ------------------------------------------------------------------------- */

export interface MediaUploadFieldOptions {
  kind?: MediaKind;
  viewOnce?: boolean;
  voiceNote?: boolean;
  /** Voice-note length in milliseconds, excluding paused time. */
  durationMs?: number;
  /** Voice-note peaks as 0..100 integers; sent as a JSON array field. */
  waveform?: readonly number[] | null;
}

/**
 * Multipart fields that accompany a media upload. Kept pure so voice-note
 * metadata can be tested without XMLHttpRequest or FormData.
 */
export function mediaUploadFields(
  options: MediaUploadFieldOptions,
): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  if (options.kind) fields.push(["kind", options.kind]);
  if (options.viewOnce) fields.push(["view_once", "true"]);
  if (options.voiceNote) fields.push(["voice_note", "true"]);
  if (
    options.durationMs !== undefined &&
    Number.isFinite(options.durationMs) &&
    options.durationMs >= 0
  ) {
    fields.push([
      "duration_ms",
      String(Math.max(0, Math.round(options.durationMs))),
    ]);
  }
  const peaks = sanitizeWaveformPeaks(options.waveform);
  if (peaks.length > 0) {
    fields.push(["waveform", JSON.stringify(peaks)]);
  }
  return fields;
}

/* ------------------------------------------------------------------------- */
/* Auth                                                                      */
/* ------------------------------------------------------------------------- */

export const api = {
  health(): Promise<Health> {
    return request<Health>("/health", { auth: false, quiet: true });
  },

  /** Public: whether this server has an owner yet, its user count, and optional account cap (0 = unlimited). */
  instance(signal?: AbortSignal): Promise<InstanceResponse> {
    return request<InstanceResponse>("/instance", {
      auth: false,
      quiet: true,
      signal,
    });
  },

  /** Public first-run setup. Only succeeds while no account exists. */
  setup(body: SetupRequest): Promise<AuthResponse> {
    return request<AuthResponse>("/setup", {
      method: "POST",
      body,
      auth: false,
      quiet: true,
    });
  },

  /** Owner only. Raising the limit or setting it to 0 (unlimited) reopens registration. */
  updateInstance(body: InstancePatch): Promise<InstanceResponse> {
    return request<InstanceResponse>("/instance", { method: "PATCH", body });
  },

  register(body: RegisterRequest): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/register", {
      method: "POST",
      body,
      auth: false,
      quiet: true,
    });
  },

  /**
   * Ask whether a username can be registered, before deriving the vault key.
   * That derivation is deliberately expensive, so a taken name should cost a
   * round trip, not a minute of Argon2.
   */
  checkUsername(body: UsernameCheckRequest): Promise<UsernameCheckResponse> {
    return request<UsernameCheckResponse>("/auth/username", {
      method: "POST",
      body,
      auth: false,
      quiet: true,
    });
  },

  login(body: LoginRequest): Promise<LoginResponse> {
    return request<LoginResponse>("/auth/login", {
      method: "POST",
      body,
      auth: false,
      quiet: true,
    });
  },

  /** `vault` is required when the account password also unlocks the vault. */
  changePassword(body: {
    current_password: string;
    new_password: string;
    vault?: EncryptedVault;
  }): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/auth/password", { method: "POST", body });
  },

  /** `null` clears the name, so the username is shown again. */
  updateProfile(displayName: string | null): Promise<UpdateProfileResponse> {
    return request<UpdateProfileResponse>("/auth/profile", {
      method: "PATCH",
      body: { display_name: displayName },
    });
  },

  replaceVault(vault: EncryptedVault): Promise<{ vault: Vault }> {
    return request<{ vault: Vault }>("/auth/vault", {
      method: "PUT",
      body: { vault },
    });
  },

  unlock(dekB64: string): Promise<UnlockResponse> {
    const body: UnlockRequest = { dek_b64: dekB64 };
    return request<UnlockResponse>("/auth/unlock", {
      method: "POST",
      body,
      // A 401 here usually means the DEK was rejected, not that the session
      // ended. The provider disambiguates with /auth/session before logging out.
      quiet: true,
    });
  },

  lock(
    options: { token?: string; timeoutMs?: number; quiet?: boolean } = {},
  ): Promise<LockResponse> {
    return request<LockResponse>("/auth/lock", {
      method: "POST",
      token: options.token,
      timeoutMs: options.timeoutMs ?? AUTH_TIMEOUT_MS,
      ...(options.quiet ? { quiet: true } : {}),
    });
  },

  logout(
    options: {
      token?: string;
      timeoutMs?: number;
      quiet?: boolean;
    } = {},
  ): Promise<OkResponse> {
    return request<OkResponse>("/auth/logout", {
      method: "POST",
      token: options.token,
      timeoutMs: options.timeoutMs ?? AUTH_TIMEOUT_MS,
      ...(options.quiet ? { quiet: true } : {}),
    });
  },

  session(): Promise<SessionResponse> {
    return request<SessionResponse>("/auth/session");
  },

  /* ----------------------------------------------------------------------- */
  /* Per-user preferences                                                    */
  /* ----------------------------------------------------------------------- */

  /**
   * Every preference, already merged with the defaults by the server. A
   * missing key still means the default, so callers normalize the response.
   */
  preferences(signal?: AbortSignal): Promise<UserPreferences> {
    return request<UserPreferences>("/preferences", { signal });
  },

  /** Sends a partial object and returns the full merged preferences. */
  updatePreferences(patch: PreferencePatch): Promise<UserPreferences> {
    return request<UserPreferences>("/preferences", {
      method: "PATCH",
      body: patch,
    });
  },

  /* ----------------------------------------------------------------------- */
  /* Chats                                                                   */
  /* ----------------------------------------------------------------------- */

  listChats(
    query: {
      source?: SourceId;
      account_id?: string;
      include_snoozed?: boolean;
    } = {},
    signal?: AbortSignal,
  ): Promise<ChatsResponse> {
    const params = new URLSearchParams();
    if (query.source) params.set("source", query.source);
    if (query.account_id) params.set("account_id", query.account_id);
    if (query.include_snoozed) params.set("include_snoozed", "1");
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<ChatsResponse>(`/chats${suffix}`, { signal });
  },

  getChat(id: string, signal?: AbortSignal): Promise<Chat> {
    return request<Chat>(`/chats/${encodeURIComponent(id)}`, { signal });
  },

  /**
   * Open or reuse a 1:1 ppipac room with another account by username.
   * Older servers return 404, which callers should surface as unsupported.
   */
  openDirectChat(username: string): Promise<Chat> {
    return request<Chat>("/chats/direct", {
      method: "POST",
      body: { username },
    });
  },

  /**
   * Unified "New chat" directory search across every connected source.
   * An empty query returns recent direct chats and makes no bridge calls.
   */
  async directorySearch(
    q: string,
    options: { source?: SourceId; limit?: number; signal?: AbortSignal } = {},
  ): Promise<DirectorySearchResponse> {
    const params = new URLSearchParams();
    const term = q.trim();
    if (term) params.set("q", term);
    if (options.source) params.set("source", options.source);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    const suffix = params.toString() ? `?${params.toString()}` : "";
    const raw = await request<unknown>(`/directory/search${suffix}`, {
      signal: options.signal,
    });
    const result = normalizeDirectorySearchResponse(raw);
    if (!result) {
      throw new ApiError(500, "invalid_response", "The directory response was empty.");
    }
    return result;
  },

  /** Open or create a direct chat on one connected source. */
  async startDirectChat(body: DirectStartRequest): Promise<DirectStartResponse> {
    const raw = await request<unknown>("/chats/direct/start", {
      method: "POST",
      body,
    });
    const result = normalizeDirectStartResponse(raw);
    if (!result) {
      throw new ApiError(500, "invalid_response", "The direct chat response was empty.");
    }
    return result;
  },

  /** Create or reuse an SMS chat by E.164 number. */
  async createSmsChat(phone: string): Promise<Chat> {
    const raw = await request<unknown>("/sms/chats", {
      method: "POST",
      body: { phone },
    });
    if (raw && typeof raw === "object") {
      const record = raw as Record<string, unknown>;
      if (record.chat && typeof record.chat === "object") {
        return record.chat as Chat;
      }
      if (typeof record.id === "string") return raw as Chat;
    }
    throw new ApiError(500, "invalid_response", "The SMS chat response was empty.");
  },

  listChatParticipants(chatId: string): Promise<ChatParticipant[]> {
    return request<ChatParticipantsResponse>(
      `/chats/${encodeURIComponent(chatId)}/participants`,
    ).then((response) => response.participants ?? []);
  },

  /** Mark every chat read, or only one bridge source's chats. */
  markAllRead(source?: SourceId): Promise<MarkAllReadResponse> {
    const body: MarkAllReadRequest = source ? { source } : {};
    return request<ChatsResponse>("/chats/read", { method: "POST", body });
  },

  /** Open or reuse the 1:1 direct chat with a group message's sender. */
  openDirectChatFromMessage(messageId: string): Promise<Chat> {
    const body: OpenDirectChatFromMessageRequest = { message_id: messageId };
    return request<Chat>("/chats/direct/from-message", {
      method: "POST",
      body,
    });
  },

  /** Open the caller's 1:1 room with the server's clip pal assistant. */
  openAssistantChat(): Promise<Chat> {
    return request<Chat>("/assistant/chat", { method: "POST" });
  },

  /** Leave a group on its network and tombstone it locally. */
  async leaveGroup(chatId: string): Promise<void> {
    await request<LeaveChatResponse | void>(
      `/chats/${encodeURIComponent(chatId)}/leave`,
      { method: "POST" },
    );
  },

  /** Group metadata and members for admins; normalized to a flat state. */
  async chatGroup(chatId: string): Promise<ChatGroupState> {
    return requireChatGroupState(
      await request<unknown>(`/chats/${encodeURIComponent(chatId)}/group`),
    );
  },

  async updateGroupSubject(
    chatId: string,
    subject: string,
  ): Promise<ChatGroupState> {
    return requireChatGroupState(
      await request<unknown>(
        `/chats/${encodeURIComponent(chatId)}/group/subject`,
        { method: "POST", body: { subject } },
      ),
    );
  },

  async updateGroupDescription(
    chatId: string,
    description: string,
  ): Promise<ChatGroupState> {
    return requireChatGroupState(
      await request<unknown>(
        `/chats/${encodeURIComponent(chatId)}/group/description`,
        { method: "POST", body: { description } },
      ),
    );
  },

  async updateGroupParticipants(
    chatId: string,
    action: GroupParticipantAction,
    participants: string[],
  ): Promise<ChatGroupState> {
    return requireChatGroupState(
      await request<unknown>(
        `/chats/${encodeURIComponent(chatId)}/group/participants`,
        { method: "POST", body: { action, participants } },
      ),
    );
  },

  async updateGroupSettings(
    chatId: string,
    settings: ChatGroupSettingsPatch,
  ): Promise<ChatGroupState> {
    return requireChatGroupState(
      await request<unknown>(
        `/chats/${encodeURIComponent(chatId)}/group/settings`,
        { method: "POST", body: settings },
      ),
    );
  },

  /** Delta sync from a cursor or legacy RFC 3339 timestamp. */
  sync(
    since: string,
    query: { limit?: number; messages?: boolean; compact?: boolean } = {},
  ): Promise<SyncResponse> {
    const params = new URLSearchParams({ since });
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.messages === false) params.set("messages", "0");
    if (query.compact) params.set("compact", "1");
    return request<SyncResponse>(`/sync?${params.toString()}`);
  },

  /** Additive beta conversation settings. A 404/501 means the server is older. */
  async updateChat(id: string, patch: ChatActionPatch): Promise<PatchChatResponse> {
    return request<PatchChatResponse>(`/chats/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: patch,
    });
  },

  /** Hide a chat from the inbox until `until` (RFC 3339). */
  snoozeChat(id: string, until: string): Promise<Chat> {
    return request<Chat>(`/chats/${encodeURIComponent(id)}/snooze`, {
      method: "POST",
      body: { until },
    });
  },

  unsnoozeChat(id: string): Promise<Chat> {
    return request<Chat>(`/chats/${encodeURIComponent(id)}/snooze`, {
      method: "DELETE",
    });
  },

  listMessages(
    chatId: string,
    query: MessageListQuery & { thread_id?: string; compact?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<MessagePage> {
    const params = new URLSearchParams();
    if (query.before) params.set("before", query.before);
    if (query.limit) params.set("limit", String(query.limit));
    if (query.include_deleted) params.set("include_deleted", query.include_deleted);
    if (query.thread_id) params.set("thread_id", query.thread_id);
    if (query.compact) params.set("compact", "1");
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<MessagePage>(
      `/chats/${encodeURIComponent(chatId)}/messages${suffix}`,
      { signal },
    );
  },

  /** One page of a chat's Media tab: attachments, files, audio and links. */
  chatMedia(
    chatId: string,
    options: ChatMediaQuery & { before?: string | null } = {},
    signal?: AbortSignal,
  ): Promise<ChatMediaPage> {
    const params = new URLSearchParams();
    const kind: ChatMediaFilter = options.kind ?? "all";
    params.set("kind", kind);
    if (options.before) params.set("before", options.before);
    params.set("limit", String(options.limit ?? 60));
    return request<ChatMediaPage>(
      `/chats/${encodeURIComponent(chatId)}/media?${params.toString()}`,
      { signal },
    );
  },

  sendMessage(
    chatId: string,
    body: MessageCreate | BetaMessageCreate,
  ): Promise<BetaMessage> {
    return request<BetaMessage>(`/chats/${encodeURIComponent(chatId)}/messages`, {
      method: "POST",
      body,
      // One tab sends for all of them, so it must not wait forever. Sending the
      // same client id again returns the message if it did arrive.
      timeoutMs: SEND_TIMEOUT_MS,
    });
  },

  editMessage(messageId: string, body: MessagePatch): Promise<Message> {
    return request<Message>(`/messages/${encodeURIComponent(messageId)}`, {
      method: "PATCH",
      body,
    });
  },

  deleteMessage(messageId: string, forEveryone: boolean): Promise<Message> {
    const suffix = forEveryone ? "?for_everyone=true" : "";
    return request<Message>(`/messages/${encodeURIComponent(messageId)}${suffix}`, {
      method: "DELETE",
    });
  },

  revealMessage(messageId: string): Promise<Message> {
    return request<Message>(`/messages/${encodeURIComponent(messageId)}/reveal`, {
      method: "POST",
    });
  },

  markViewed(messageId: string): Promise<ViewedResponse> {
    return request<ViewedResponse>(
      `/messages/${encodeURIComponent(messageId)}/viewed`,
      { method: "POST" },
    );
  },

  /** Ask the server to transcribe a voice note (200 ready or 202 pending). */
  async transcribeMessage(messageId: string): Promise<MessageTranscript> {
    const raw = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/transcribe`,
      { method: "POST" },
    );
    const transcript = parseTranscriptResponse(raw, messageId);
    if (!transcript) throw invalidResponse();
    return transcript;
  },

  /** Read the current transcript job status for a voice note. */
  async getTranscript(
    messageId: string,
    signal?: AbortSignal,
  ): Promise<MessageTranscript> {
    const raw = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/transcript`,
      { signal },
    );
    const transcript = parseTranscriptResponse(raw, messageId);
    if (!transcript) throw invalidResponse();
    return transcript;
  },

  /**
   * Not in the published contract yet; the backend agent is adding it.
   * A 404/405 means the server does not support it, which is not an error.
   */
  async markRead(chatId: string): Promise<void> {
    try {
      await request<OkResponse>(`/chats/${encodeURIComponent(chatId)}/read`, {
        method: "POST",
      });
    } catch (error) {
      if (isApiError(error) && [404, 405, 501].includes(error.status)) return;
      throw error;
    }
  },

  /** Optional typing endpoint, also being added server-side. */
  async sendTyping(chatId: string, isTyping: boolean): Promise<void> {
    try {
      await request<OkResponse>(`/chats/${encodeURIComponent(chatId)}/typing`, {
        method: "POST",
        body: { is_typing: isTyping },
      });
    } catch (error) {
      if (isApiError(error) && [404, 405, 501].includes(error.status)) return;
      throw error;
    }
  },

  /* ----------------------------------------------------------------------- */
  /* Sources and bridge accounts                                             */
  /* ----------------------------------------------------------------------- */

  async listSources(signal?: AbortSignal): Promise<SourceDefinition[]> {
    const response = await request<unknown>("/sources", { signal });
    const sources = unwrapSources(response);
    if (!sources) {
      throw new ApiError(500, "invalid_response", "The sources response was empty.");
    }
    return sources;
  },

  async listAccounts(signal?: AbortSignal): Promise<BridgeAccount[]> {
    const response = await request<unknown>("/accounts", { signal });
    const accounts = Array.isArray(response)
      ? (response as BridgeAccount[])
      : Array.isArray((response as { accounts?: unknown }).accounts)
        ? ((response as { accounts: BridgeAccount[] }).accounts)
        : null;
    if (!accounts) {
      throw new ApiError(500, "invalid_response", "The accounts response was empty.");
    }
    return accounts;
  },

  async createAccount(body: CreateAccountRequest): Promise<BridgeAccount> {
    const response = await request<unknown>("/accounts", {
      method: "POST",
      body,
    });
    const account = unwrapAccount(response);
    if (!account) {
      throw new ApiError(500, "invalid_response", "The account response was empty.");
    }
    return account;
  },

  async startAccount(id: string): Promise<BridgeAccount | null> {
    return accountAction(id, "start");
  },

  async stopAccount(id: string): Promise<BridgeAccount | null> {
    return accountAction(id, "stop");
  },

  async logoutAccount(id: string): Promise<BridgeAccount | null> {
    return accountAction(id, "logout");
  },

  startAccountLogin,
  verifyAccountLogin,
  startAccountLoginQr,
  accountLoginQr,

  async updateAccount(
    id: string,
    body: UpdateAccountRequest,
  ): Promise<BridgeAccount> {
    const response = await request<unknown>(`/accounts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body,
    });
    const account = unwrapAccount(response);
    if (!account) {
      throw new ApiError(500, "invalid_response", "The account response was empty.");
    }
    return account;
  },

  async deleteAccount(id: string): Promise<void> {
    await request<void>(`/accounts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /* ----------------------------------------------------------------------- */
  /* Polls and reactions                                                     */
  /* ----------------------------------------------------------------------- */

  async createPoll(chatId: string, body: PollCreateRequest): Promise<BetaMessage> {
    const response = await request<unknown>(
      `/chats/${encodeURIComponent(chatId)}/polls`,
      { method: "POST", body },
    );
    const saved = requireMessage(response, "The poll response was empty.");
    if (saved.poll && typeof saved.poll === "object") {
      const normalized = normalizePoll(saved.poll);
      if (normalized) return { ...saved, poll: normalized } as BetaMessage;
    }
    return saved;
  },

  async getPoll(messageId: string): Promise<Poll> {
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/poll`,
    );
    const poll = pollFromResponse(response);
    if (!poll) {
      throw new ApiError(500, "invalid_response", "The poll response was empty.");
    }
    return poll;
  },

  async votePoll(messageId: string, optionIds: string[]): Promise<Poll | null> {
    const body: VoteRequest = { option_ids: optionIds };
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/vote`,
      { method: "POST", body },
    );
    return pollFromResponse(response);
  },

  async closePoll(messageId: string): Promise<Poll | null> {
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/poll/close`,
      { method: "POST" },
    );
    return pollFromResponse(response);
  },

  /**
   * Toggle a reaction on a message. The server adds the emoji for the current
   * user or removes it when already present; omit `remove` to use that toggle.
   */
  async reactToMessage(messageId: string, emoji: string): Promise<BetaMessage> {
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/react`,
      { method: "POST", body: { emoji } },
    );
    return requireMessage(response, "The reaction response was empty.");
  },

  /** Save or unsave a message. Starring is local and never hits the network. */
  async setMessageStarred(
    messageId: string,
    starred: boolean,
  ): Promise<BetaMessage> {
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/star`,
      { method: "POST", body: { starred } },
    );
    return requireMessage(response, "The saved-message response was empty.");
  },

  /** Pin a message to the chat with a timed expiry (WhatsApp only). */
  async pinMessage(
    messageId: string,
    options: { pinned?: boolean; durationSeconds?: number } = {},
  ): Promise<BetaMessage> {
    const body: { pinned: boolean; duration_seconds?: number } = {
      pinned: options.pinned ?? true,
    };
    if (options.durationSeconds !== undefined) {
      body.duration_seconds = options.durationSeconds;
    }
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/pin`,
      { method: "POST", body },
    );
    return requireMessage(response, "The pin response was empty.");
  },

  async unpinMessage(messageId: string): Promise<BetaMessage> {
    const response = await request<unknown>(
      `/messages/${encodeURIComponent(messageId)}/pin`,
      { method: "DELETE" },
    );
    return requireMessage(response, "The unpin response was empty.");
  },

  /** Starred messages across every chat, newest save first. */
  savedMessages(limit = 50, offset = 0): Promise<SavedMessages> {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    return request<SavedMessages>(`/messages/starred?${params.toString()}`);
  },

  /** Full-text search across the authenticated user's messages. */
  search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
    const params = new URLSearchParams({ q: query.q });
    if (query.source) params.set("source", query.source);
    if (query.account_id) params.set("account_id", query.account_id);
    if (query.chat_id) params.set("chat_id", query.chat_id);
    if (query.kind) params.set("kind", query.kind);
    if (query.has_media !== undefined)
      params.set("has_media", query.has_media ? "1" : "0");
    if (query.starred !== undefined)
      params.set("starred", query.starred ? "1" : "0");
    if (query.is_group !== undefined)
      params.set("is_group", query.is_group ? "1" : "0");
    if (query.since !== undefined) params.set("since", String(query.since));
    if (query.until !== undefined) params.set("until", String(query.until));
    if (query.limit) params.set("limit", String(query.limit));
    if (query.offset) params.set("offset", String(query.offset));
    if (query.include_deleted) params.set("include_deleted", "1");
    return request<SearchResponse>(`/search?${params.toString()}`, { signal });
  },

  /** The target message plus older/newer neighbours for jump-to-context. */
  messageContext(
    messageId: string,
    before = 25,
    after = 25,
    signal?: AbortSignal,
  ): Promise<MessageContext> {
    const params = new URLSearchParams({
      before: String(before),
      after: String(after),
    });
    return request<MessageContext>(
      `/messages/${encodeURIComponent(messageId)}/context?${params.toString()}`,
      { signal },
    );
  },

  /* ----------------------------------------------------------------------- */
  /* Rules                                                                   */
  /* ----------------------------------------------------------------------- */

  async listRules(signal?: AbortSignal): Promise<Rule[]> {
    const response = await request<RulesResponse>("/rules", { signal });
    return response.rules;
  },

  createRule(body: RuleInput): Promise<Rule> {
    return request<Rule>("/rules", { method: "POST", body });
  },

  getRule(id: string, signal?: AbortSignal): Promise<Rule> {
    return request<Rule>(`/rules/${encodeURIComponent(id)}`, { signal });
  },

  updateRule(id: string, body: RulePatch): Promise<Rule> {
    return request<Rule>(`/rules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body,
    });
  },

  setRuleEnabled(id: string, enabled: boolean): Promise<Rule> {
    const body: EnableRuleRequest = { enabled };
    return request<Rule>(`/rules/${encodeURIComponent(id)}/enable`, {
      method: "POST",
      body,
    });
  },

  deleteRule(id: string): Promise<void> {
    return request<void>(`/rules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  reorderRules(ids: string[]): Promise<OkResponse> {
    const body: ReorderRulesRequest = { ids };
    return request<OkResponse>("/rules/reorder", { method: "POST", body });
  },

  previewRule(body: RulePreviewRequest): Promise<RulePreviewResponse> {
    return request<RulePreviewResponse>("/rules/preview", {
      method: "POST",
      body,
    });
  },

  async listRuleRuns(id: string, limit = 50): Promise<RuleRun[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    const response = await request<RuleRunsResponse>(
      `/rules/${encodeURIComponent(id)}/runs?${params.toString()}`,
    );
    return response.runs;
  },

  /* ----------------------------------------------------------------------- */
  /* Scheduled messages and reminders                                        */
  /* ----------------------------------------------------------------------- */

  async listScheduled(status?: string): Promise<ScheduledMessage[]> {
    const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
    const response = await request<ScheduledMessagesResponse>(
      `/scheduled${suffix}`,
    );
    return response.scheduled ?? [];
  },

  scheduleMessage(body: {
    chat_id: string;
    text?: string;
    media_ids?: string[];
    reply_to?: string;
    private_reply_message_id?: string;
    thread_id?: string;
    mentions?: string[];
    mention_all?: boolean;
    send_at: string;
    idempotency_key?: string;
  }): Promise<ScheduledMessage> {
    return request<ScheduledMessage>("/scheduled", { method: "POST", body });
  },

  rescheduleScheduled(id: string, sendAt: string): Promise<ScheduledMessage> {
    return request<ScheduledMessage>(`/scheduled/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { send_at: sendAt },
    });
  },

  cancelScheduled(id: string): Promise<ScheduledMessage> {
    return request<ScheduledMessage>(`/scheduled/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  retryScheduled(id: string): Promise<ScheduledMessage> {
    return request<ScheduledMessage>(
      `/scheduled/${encodeURIComponent(id)}/retry`,
      { method: "POST" },
    );
  },

  async remindMessage(
    messageId: string,
    at: string,
    note?: string | null,
  ): Promise<Reminder> {
    return request<Reminder>(`/messages/${encodeURIComponent(messageId)}/remind`, {
      method: "POST",
      body: { at, ...(note ? { note } : {}) },
    });
  },

  async listReminders(includeDone = false): Promise<Reminder[]> {
    const suffix = includeDone ? "?include_done=1" : "";
    const response = await request<RemindersResponse>(`/reminders${suffix}`);
    return response.reminders ?? [];
  },

  async updateReminder(
    id: string,
    patch: { at?: string; note?: string | null; done?: boolean },
  ): Promise<Reminder> {
    return request<Reminder>(`/reminders/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: patch,
    });
  },

  async deleteReminder(id: string): Promise<void> {
    await request<void>(`/reminders/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /* ----------------------------------------------------------------------- */
  /* Media                                                                   */
  /* ----------------------------------------------------------------------- */

  uploadMedia(
    file: File,
    options: {
      kind?: MediaKind;
      viewOnce?: boolean;
      voiceNote?: boolean;
      durationMs?: number;
      waveform?: number[] | null;
      onProgress?: (percent: number) => void;
    } = {},
  ): Promise<MediaRef> {
    const token = authToken();
    if (!token) {
      return Promise.reject(new ApiError(401, "unauthorized", "No session token"));
    }

    const form = new FormData();
    form.append("file", file, file.name);
    for (const [name, value] of mediaUploadFields(options)) {
      form.append(name, value);
    }

    return new Promise<MediaRef>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/media`);
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.responseType = "text";
      xhr.timeout = 120_000;

      xhr.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable || event.total === 0) return;
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        options.onProgress?.(percent);
      });

      xhr.addEventListener("load", () => {
        let data: unknown = null;
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          const response = data as MediaResponse | null;
          if (!response?.media) {
            reject(new ApiError(500, "invalid_response", "Upload response was empty"));
            return;
          }
          options.onProgress?.(100);
          resolve(response.media);
          return;
        }
        notifyStatus(xhr.status);
        const envelope = data as ErrorEnvelope | null;
        reject(
          new ApiError(
            xhr.status,
            envelope?.error?.code ?? `http_${xhr.status}`,
            envelope?.error?.message ?? xhr.statusText,
          ),
        );
      });

      xhr.addEventListener("error", () => {
        reject(
          new ApiError(0, "server_unreachable", "Could not reach the ppipac server."),
        );
      });

      xhr.addEventListener("timeout", () => {
        reject(new ApiError(0, "server_unreachable", "The upload timed out."));
      });

      xhr.addEventListener("abort", () => {
        reject(new ApiError(0, "upload_aborted", "Upload cancelled."));
      });

      xhr.send(form);
    });
  },

  /**
   * Authenticated profile photo bytes (chat or group sender). `signal` lets a
   * row that scrolled away cancel the request; a hung server is cut off too.
   */
  async avatarBlob(path: string, signal?: AbortSignal): Promise<Blob> {
    return (await api.avatarPhoto(path, signal)).blob;
  },

  /** `full` is false when the server could only send the list-size photo. */
  async avatarPhoto(path: string, signal?: AbortSignal): Promise<ViewerPhoto> {
    const token = authToken();
    if (!token) {
      throw new ApiError(401, "unauthorized", "No session token");
    }

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15_000);

    try {
      let response: Response;
      try {
        response = await fetch(`${API_BASE}${path}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "image/*",
          },
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (error) {
        if (timedOut) {
          throw new ApiError(
            0,
            "server_unreachable",
            "The avatar request timed out.",
          );
        }
        if (controller.signal.aborted) throw error;
        throw new ApiError(
          0,
          "server_unreachable",
          "Could not reach the ppipac server.",
        );
      }

      if (!response.ok) {
        const { code, message, details } = await parseError(response);
        notifyStatus(response.status);
        throw new ApiError(response.status, code, message, null, details);
      }

      return {
        blob: await response.blob(),
        full: response.headers.get("X-Avatar-Variant") !== "thumbnail",
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  },

  async mediaBlob(
    mediaId: string,
    options: {
      thumbnail?: boolean;
      reveal?: boolean;
      open?: boolean;
      width?: number;
    } = {},
  ): Promise<Blob> {
    const path = options.thumbnail
      ? `/media/${encodeURIComponent(mediaId)}/thumbnail`
      : `/media/${encodeURIComponent(mediaId)}`;
    const params = new URLSearchParams();
    if (
      options.thumbnail &&
      typeof options.width === "number" &&
      Number.isFinite(options.width) &&
      options.width > 0
    ) {
      params.set("w", String(Math.round(options.width)));
    }
    if (options.reveal) params.set("reveal", "1");
    // `open=1` is the deliberate tap that spends a view-once message's view.
    if (options.open) params.set("open", "1");
    const suffix = params.toString() ? `?${params.toString()}` : "";

    const token = authToken();
    if (!token) {
      throw new ApiError(401, "unauthorized", "No session token");
    }

    let response: Response;
    try {
      response = await fetch(`${API_BASE}${path}${suffix}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
    } catch {
      throw new ApiError(0, "server_unreachable", "Could not reach the ppipac server.");
    }

    if (!response.ok) {
      let code = `http_${response.status}`;
      let message = response.statusText;
      try {
        const envelope = (await response.json()) as ErrorEnvelope;
        code = envelope.error?.code ?? code;
        message = envelope.error?.message ?? message;
      } catch {
        // Binary or empty error body.
      }
      notifyStatus(response.status);
      throw new ApiError(response.status, code, message);
    }

    return response.blob();
  },

  /**
   * Whole-account data export as JSON. Every account exports its own storage.
   * `includeMedia` base64-encodes attachment bytes, which can make the file
   * much larger. This is not a backup: the server returns 409
   * `server_backup_pending` while a legacy server backup still exists.
   */
  async exportAccount(
    options: { includeDeleted?: boolean; includeMedia?: boolean } = {},
  ): Promise<Blob> {
    const params = new URLSearchParams();
    if (options.includeDeleted === false) params.set("include_deleted", "0");
    if (options.includeMedia) params.set("include_media", "1");
    const suffix = params.toString() ? `?${params.toString()}` : "";

    const token = authToken();
    if (!token) {
      throw new ApiError(401, "unauthorized", "No session token");
    }

    let response: Response;
    try {
      response = await fetch(`${API_BASE}/export${suffix}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
    } catch {
      throw new ApiError(0, "server_unreachable", "Could not reach the ppipac server.");
    }

    if (!response.ok) {
      const { code, message, details } = await parseError(response);
      notifyStatus(response.status);
      throw new ApiError(response.status, code, message, null, details);
    }

    return response.blob();
  },

  /* ----------------------------------------------------------------------- */
  /* Legacy server-hosted backup (must be moved to Drive or deleted)         */
  /* ----------------------------------------------------------------------- */

  getServerBackupStatus,
  moveServerBackups,
  deleteServerBackups,

  /* ----------------------------------------------------------------------- */
  /* Google Drive encrypted vault backup                                     */
  /* ----------------------------------------------------------------------- */

  async driveBackupStatus(signal?: AbortSignal): Promise<DriveStatus> {
    return driveStatus(await request<DriveStatus>("/backup/drive/status", { signal }));
  },

  /**
   * `allowOther` links a Google account without the files that are only on
   * Drive; they count as lost until the first account is back.
   */
  driveBackupConnect(
    returnTo?: string,
    allowOther = false,
  ): Promise<DriveConnectResponse> {
    const body: DriveConnectRequest & { allow_other_account?: boolean } = {
      ...(returnTo ? { return_to: returnTo } : {}),
      ...(allowOther ? { allow_other_account: true } : {}),
    };
    return request<DriveConnectResponse>("/backup/drive/connect", {
      method: "POST",
      body,
    });
  },

  /**
   * `removeFiles` also deletes the copies on Drive, in the background.
   * `discardOffloaded` gives up files that are only there.
   */
  async driveBackupDisconnect(
    removeFiles = false,
    discardOffloaded = false,
  ): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>("/backup/drive/disconnect", {
        method: "POST",
        body: {
          remove_files: removeFiles,
          ...(discardOffloaded ? { discard_offloaded: true } : {}),
        },
      }),
    );
  },

  /** Bring all files that are only on Drive back to the server. */
  async driveFetchBack(
    options: { disconnect?: boolean; removeFiles?: boolean } = {},
  ): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>("/backup/drive/offload/fetch-back", {
        method: "POST",
        body: {
          disconnect: options.disconnect === true,
          remove_files: options.removeFiles === true,
        },
      }),
    );
  },

  async driveOffloadAction(
    action: "resume" | "fetch-back/cancel",
  ): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>(`/backup/drive/offload/${action}`, {
        method: "POST",
      }),
    );
  },

  async driveBackupRun(): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>("/backup/drive/run", { method: "POST" }),
    );
  },

  driveBackupList(signal?: AbortSignal): Promise<DriveBackupList> {
    return request<DriveBackupList>("/backup/drive/backups", { signal });
  },

  async driveBackupUpdateSettings(
    patch: DriveSettingsUpdate,
  ): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>("/backup/drive/settings", { method: "PATCH", body: patch }),
    );
  },

  async driveMediaAction(
    action: "pause" | "resume" | "retry",
  ): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>(`/backup/drive/media/${action}`, { method: "POST" }),
    );
  },

  async driveMediaErrors(signal?: AbortSignal): Promise<DriveFileError[]> {
    return parseDriveFileErrors(
      await request<unknown>("/backup/drive/media/errors", { signal }),
    );
  },

  /** "Not now" on the chat list card; the server remembers it for good. */
  async driveBackupDismissPrompt(): Promise<DriveStatus> {
    return driveStatus(
      await request<DriveStatus>("/backup/drive/prompt/dismiss", { method: "POST" }),
    );
  },

  async driveRestoreBackups(signal?: AbortSignal): Promise<RestoreBackupList> {
    const list = parseRestoreBackups(
      await request<unknown>("/backup/drive/restore/backups", { signal }),
    );
    if (!list) throw invalidResponse();
    return list;
  },

  /** Null when nothing was ever restored. Works with a locked vault. */
  async driveRestoreStatus(signal?: AbortSignal): Promise<RestoreStatus | null> {
    return restoreStatus(
      await request<unknown>("/backup/drive/restore/status", { signal }),
    );
  },

  async driveRestoreStart(body: {
    backup_id: string;
    dek_b64: string;
    vault: EncryptedVault;
    replace_existing: boolean;
  }): Promise<RestoreStatus | null> {
    return restoreStatus(
      await request<unknown>("/backup/drive/restore/start", {
        method: "POST",
        body,
      }),
    );
  },

  async driveRestoreAction(
    action: "cancel" | "retry",
  ): Promise<RestoreStatus | null> {
    return restoreStatus(
      await request<unknown>(`/backup/drive/restore/${action}`, {
        method: "POST",
      }),
    );
  },

  /* ----------------------------------------------------------------------- */
  /* WhatsApp                                                                */
  /* ----------------------------------------------------------------------- */

  async whatsappStatus(): Promise<WhatsAppStatus> {
    return requireWhatsAppStatus(await request<unknown>("/whatsapp/status"));
  },

  /**
   * Start/resume the WhatsApp session. `phoneNumber` asks for a pairing code
   * (sent over WS as `whatsapp.pairing_code`); `restart`/`replace` opens a
   * fresh socket and, for an explicit replace, wipes old linked credentials.
   */
  async startWhatsApp(options?: {
    phoneNumber?: string;
    restart?: boolean;
    replace?: boolean;
  }): Promise<WhatsAppStatus> {
    const body =
      options &&
      (options.phoneNumber !== undefined ||
        options.restart !== undefined ||
        options.replace !== undefined)
        ? {
            ...(options.phoneNumber !== undefined
              ? { phone_number: options.phoneNumber }
              : {}),
            ...(options.restart ? { restart: true } : {}),
            ...(options.replace ? { replace: true } : {}),
          }
        : undefined;
    return requireWhatsAppStatus(
      await request<unknown>("/whatsapp/session", {
        method: "POST",
        ...(body === undefined ? {} : { body }),
      }),
    );
  },

  /** Abandon an unfinished pairing attempt; a linked account is untouched. */
  async stopWhatsApp(): Promise<WhatsAppStatus> {
    return requireWhatsAppStatus(
      await request<unknown>("/whatsapp/stop", { method: "POST" }),
    );
  },

  async logoutWhatsApp(): Promise<WhatsAppStatus> {
    const raw = await request<unknown>("/whatsapp/logout", { method: "POST" });
    return unwrapWhatsAppStatus(raw) ?? disconnectedWhatsAppStatus();
  },

  whatsappContacts(): Promise<WhatsAppContactsResponse> {
    return request<WhatsAppContactsResponse>("/whatsapp/contacts");
  },
};
