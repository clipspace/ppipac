import {
  API_BASE_PATH,
  type AuthResponse,
  type Chat,
  type ChatsResponse,
  type ErrorEnvelope,
  type Health,
  type InstancePatch,
  type InstanceResponse,
  type LockResponse,
  type LoginRequest,
  type LoginResponse,
  type MediaKind,
  type MediaRef,
  type MediaResponse,
  type Message,
  type MessageCreate,
  type MessageListQuery,
  type MessagePage,
  type MessagePatch,
  type OkResponse,
  type RegisterRequest,
  type SessionResponse,
  type SetupRequest,
  type UnlockRequest,
  type UnlockResponse,
  type ViewedResponse,
  type WhatsAppContactsResponse,
  type WhatsAppStatus,
} from "@ppipac/contracts";

export const API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080"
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
  | "server_unreachable"
  | "internal_error"
  | "unknown";

const STATUS_KIND: Record<number, ApiErrorKind> = {
  0: "server_unreachable",
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  410: "gone",
  413: "payload_too_large",
  423: "locked",
  500: "internal_error",
  502: "bridge_unavailable",
  503: "server_unreachable",
  504: "server_unreachable",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly kind: ApiErrorKind;
  readonly requestId: string | null;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.kind = STATUS_KIND[status] ?? "unknown";
    this.requestId = requestId;
  }

  /** A short line suitable for inline UI copy. */
  get displayMessage(): string {
    switch (this.kind) {
      case "unauthorized":
        return "Your session has ended. Sign in again.";
      case "forbidden":
        return "This action is not allowed on this account.";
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
        return "The WhatsApp bridge is not reachable.";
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

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
  /** Do not run the global 401/423 side effects. Login uses this. */
  quiet?: boolean;
}

async function parseError(
  response: Response,
): Promise<{ code: string; message: string }> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "error" in data) {
      const envelope = data as ErrorEnvelope;
      return {
        code: envelope.error?.code ?? "unknown",
        message: envelope.error?.message ?? response.statusText,
      };
    }
  } catch {
    // Fall through to the status text.
  }
  return { code: `http_${response.status}`, message: response.statusText };
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true, signal, quiet = false } = options;
  const headers = new Headers({ Accept: "application/json" });
  const token = auth ? authToken() : null;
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
    const { code, message } = await parseError(response);
    if (!quiet) notifyStatus(response.status);
    throw new ApiError(response.status, code, message);
  }

  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/* ------------------------------------------------------------------------- */
/* Auth                                                                      */
/* ------------------------------------------------------------------------- */

export const api = {
  health(): Promise<Health> {
    return request<Health>("/health", { auth: false, quiet: true });
  },

  /** Public: whether this server has an owner yet, and its user limit. */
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

  /** Owner only. Raising the limit reopens registration. */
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

  login(body: LoginRequest): Promise<LoginResponse> {
    return request<LoginResponse>("/auth/login", {
      method: "POST",
      body,
      auth: false,
      quiet: true,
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

  lock(): Promise<LockResponse> {
    return request<LockResponse>("/auth/lock", { method: "POST" });
  },

  logout(): Promise<OkResponse> {
    return request<OkResponse>("/auth/logout", { method: "POST" });
  },

  session(): Promise<SessionResponse> {
    return request<SessionResponse>("/auth/session");
  },

  /* ----------------------------------------------------------------------- */
  /* Chats                                                                   */
  /* ----------------------------------------------------------------------- */

  listChats(signal?: AbortSignal): Promise<ChatsResponse> {
    return request<ChatsResponse>("/chats", { signal });
  },

  getChat(id: string, signal?: AbortSignal): Promise<Chat> {
    return request<Chat>(`/chats/${encodeURIComponent(id)}`, { signal });
  },

  listMessages(
    chatId: string,
    query: MessageListQuery = {},
    signal?: AbortSignal,
  ): Promise<MessagePage> {
    const params = new URLSearchParams();
    if (query.before) params.set("before", query.before);
    if (query.limit) params.set("limit", String(query.limit));
    if (query.include_deleted) params.set("include_deleted", query.include_deleted);
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<MessagePage>(
      `/chats/${encodeURIComponent(chatId)}/messages${suffix}`,
      { signal },
    );
  },

  sendMessage(chatId: string, body: MessageCreate): Promise<Message> {
    return request<Message>(`/chats/${encodeURIComponent(chatId)}/messages`, {
      method: "POST",
      body,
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
  /* Media                                                                   */
  /* ----------------------------------------------------------------------- */

  uploadMedia(
    file: File,
    options: {
      kind?: MediaKind;
      viewOnce?: boolean;
      onProgress?: (percent: number) => void;
    } = {},
  ): Promise<MediaRef> {
    const token = authToken();
    if (!token) {
      return Promise.reject(new ApiError(401, "unauthorized", "No session token"));
    }

    const form = new FormData();
    form.append("file", file, file.name);
    if (options.kind) form.append("kind", options.kind);
    if (options.viewOnce) form.append("view_once", "true");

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

  async mediaBlob(
    mediaId: string,
    options: { thumbnail?: boolean; reveal?: boolean } = {},
  ): Promise<Blob> {
    const path = options.thumbnail
      ? `/media/${encodeURIComponent(mediaId)}/thumbnail`
      : `/media/${encodeURIComponent(mediaId)}`;
    const params = new URLSearchParams();
    if (options.reveal) params.set("reveal", "1");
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

  /* ----------------------------------------------------------------------- */
  /* WhatsApp                                                                */
  /* ----------------------------------------------------------------------- */

  whatsappStatus(): Promise<WhatsAppStatus> {
    return request<WhatsAppStatus>("/whatsapp/status");
  },

  startWhatsApp(): Promise<WhatsAppStatus> {
    return request<WhatsAppStatus>("/whatsapp/session", { method: "POST" });
  },

  logoutWhatsApp(): Promise<WhatsAppStatus> {
    return request<WhatsAppStatus>("/whatsapp/logout", { method: "POST" });
  },

  whatsappContacts(): Promise<WhatsAppContactsResponse> {
    return request<WhatsAppContactsResponse>("/whatsapp/contacts");
  },
};
