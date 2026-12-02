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
  ChatsResponse,
  Health,
  LockResponse,
  LoginRequest,
  LoginResponse,
  MediaKind,
  MediaRef,
  MediaResponse,
  Message,
  MessageCreate,
  MessagePage,
  MessagePatch,
  OkResponse,
  RegisterRequest,
  SessionResponse,
  UnlockResponse,
  WhatsAppStatus,
} from "@ppipac/contracts";

import { getCachedServerUrl } from "./settings";
import type {
  BootstrapPayload,
  SyncPayload,
  UploadAsset,
} from "./types";

const API = "/api/v1";

let client: ApiClient | null = null;
let token: string | null = null;
let baseUrl: string | null = null;
let onUnauthorized: (() => void) | null = null;
let onLocked: (() => void) | null = null;

export function setApiToken(next: string | null): void {
  token = next;
}

export function getApiToken(): string | null {
  return token;
}

export function setApiBaseUrl(next: string): void {
  baseUrl = next.replace(/\/+$/, "");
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

function requireClient(): ApiClient {
  if (!client) throw new ApiError(0, "not_configured", "No server is configured.");
  return client;
}

/** Watch authenticated failures for session expiry and auto-lock. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isApiError(error)) {
      if (error.status === 401) onUnauthorized?.();
      if (error.status === 423) onLocked?.();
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

export function isNotFound(error: unknown): boolean {
  return isApiError(error) && [404, 405, 501].includes(error.status);
}

export function isUnsupported(error: unknown): boolean {
  return isApiError(error) && [404, 405, 501].includes(error.status);
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return error.code === "timeout"
        ? "The server did not answer in time."
        : "The server cannot be reached.";
    }
    switch (error.status) {
      case 401:
        return "Your session has ended. Sign in again.";
      case 403:
        return "This action is not allowed on this account.";
      case 410:
        return "This view-once media has already been opened.";
      case 423:
        return "The vault is locked. Unlock to continue.";
      case 502:
        return "The WhatsApp bridge is not reachable.";
      case 413:
        return "That file is larger than this server accepts.";
      default:
        return error.message || "The request failed.";
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return "The request failed.";
}

export const api = {
  /* ---------------------------------------------------------------- system */

  health: (url: string): Promise<Health> =>
    clientFor(url).get<Health>(`${API}/health`),

  /* ------------------------------------------------------------------ auth */

  register: (body: RegisterRequest): Promise<AuthResponse> =>
    clientFor(baseUrl ?? "").post<AuthResponse>(`${API}/auth/register`, body),

  login: (body: LoginRequest): Promise<LoginResponse> =>
    clientFor(baseUrl ?? "").post<LoginResponse>(`${API}/auth/login`, body),

  session: (): Promise<SessionResponse> =>
    guarded(() => requireClient().get<SessionResponse>(`${API}/auth/session`)),

  unlock: (dekB64: string): Promise<UnlockResponse> =>
    requireClient().post<UnlockResponse>(`${API}/auth/unlock`, {
      dek_b64: dekB64,
    }),

  lock: (): Promise<LockResponse> =>
    requireClient().post<LockResponse>(`${API}/auth/lock`),

  logout: (): Promise<OkResponse> =>
    requireClient().post<OkResponse>(`${API}/auth/logout`),

  /* ----------------------------------------------------------------- chats */

  chats: (): Promise<ChatsResponse> =>
    guarded(() => requireClient().get<ChatsResponse>(`${API}/chats`)),

  chat: (id: string): Promise<Chat> =>
    guarded(() =>
      requireClient().get<Chat>(`${API}/chats/${encodeURIComponent(id)}`),
    ),

  messages: (
    chatId: string,
    options: { before?: string | null; limit?: number } = {},
  ): Promise<MessagePage> => {
    const query: Record<string, string | number> = {
      limit: options.limit ?? 50,
    };
    if (options.before) query.before = options.before;
    return guarded(() =>
      requireClient().get<MessagePage>(
        `${API}/chats/${encodeURIComponent(chatId)}/messages`,
        { query },
      ),
    );
  },

  sendMessage: (chatId: string, body: MessageCreate): Promise<Message> =>
    guarded(() =>
      requireClient().post<Message>(
        `${API}/chats/${encodeURIComponent(chatId)}/messages`,
        body,
      ),
    ),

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
    options: { thumbnail?: boolean; reveal?: boolean } = {},
  ): string {
    const suffix = options.thumbnail ? "/thumbnail" : "";
    const reveal = options.reveal ? "?reveal=1" : "";
    return `${getApiBaseUrl()}${API}/media/${encodeURIComponent(mediaId)}${suffix}${reveal}`;
  },

  mediaHeaders(): Record<string, string> {
    return token ? { Authorization: `Bearer ${token}` } : {};
  },

  uploadMedia(
    asset: UploadAsset,
    options: {
      kind?: MediaKind;
      viewOnce?: boolean;
      onProgress?: (percent: number) => void;
    } = {},
  ): Promise<MediaRef> {
    const currentToken = token;
    const origin = getApiBaseUrl();
    if (!currentToken) {
      return Promise.reject(new ApiError(401, "unauthorized", "No session token"));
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
    if (options.kind) form.append("kind", options.kind);
    if (options.viewOnce) form.append("view_once", "true");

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
          const response = data as MediaResponse | null;
          if (!response?.media) {
            reject(new ApiError(500, "invalid_response", "Upload response was empty"));
            return;
          }
          options.onProgress?.(100);
          resolve(response.media);
          return;
        }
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
        reject(new ApiError(0, "network_error", "Could not reach the ppipac server."));
      });
      xhr.addEventListener("timeout", () => {
        reject(new ApiError(0, "timeout", "The upload timed out."));
      });
      xhr.addEventListener("abort", () => {
        reject(new ApiError(0, "aborted", "Upload cancelled."));
      });

      xhr.send(form);
    });
  },

  /* --------------------------------------------------------------- WhatsApp */

  whatsappStatus: (): Promise<WhatsAppStatus> =>
    guarded(() => requireClient().get<WhatsAppStatus>(`${API}/whatsapp/status`)),

  startWhatsApp: (): Promise<WhatsAppStatus> =>
    guarded(() =>
      requireClient().post<WhatsAppStatus>(`${API}/whatsapp/session`),
    ),

  logoutWhatsApp: (): Promise<WhatsAppStatus> =>
    guarded(() =>
      requireClient().post<WhatsAppStatus>(`${API}/whatsapp/logout`),
    ),

  /* ----------------------------------------------------------- bootstrap/sync */

  bootstrap: (): Promise<BootstrapPayload> =>
    guarded(() => requireClient().get<BootstrapPayload>(`${API}/bootstrap`)),

  sync: (since: string): Promise<SyncPayload> =>
    guarded(() =>
      requireClient().get<SyncPayload>(`${API}/sync`, {
        query: { since },
      }),
    ),
};
