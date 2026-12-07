/**
 * Small, dependency-free HTTP client shared by the desktop and mobile clients.
 *
 * It deliberately knows nothing about React, storage or the vault: callers
 * pass the current bearer token and receive parsed JSON (or an `ApiError`).
 */

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue>;

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null | undefined;
  fetchImpl?: typeof fetch;
  /** Per-request timeout. Defaults to 15s. */
  timeoutMs?: number;
  /** Additional attempts for idempotent requests. Defaults to 2. */
  retries?: number;
}

export interface RequestOptions {
  query?: QueryParams;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
}

export interface UploadOptions {
  signal?: AbortSignal;
}

/** Parsed error from the server's `{"error":{"code","message"}}` envelope. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body?: unknown;

  constructor(status: number, code: string, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    if (body !== undefined) this.body = body;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRIES = 2;
const RETRY_DELAYS_MS = [300, 900] as const;

/** Serialize query params deterministically, skipping null and undefined. */
export function serializeQuery(query?: QueryParams): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value === undefined || value === null) continue;
    params.append(key, String(value));
  }
  return params.toString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFormData(value: unknown): value is FormData {
  return typeof FormData !== "undefined" && value instanceof FormData;
}

function fallbackCode(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 413:
      return "payload_too_large";
    case 423:
      return "locked";
    case 429:
      return "rate_limited";
    default:
      return status >= 500 ? "internal_error" : "http_error";
  }
}

function fallbackMessage(status: number): string {
  return `Request failed with status ${status}`;
}

function toApiError(status: number, payload: unknown): ApiError {
  let code = fallbackCode(status);
  let message = fallbackMessage(status);
  if (payload && typeof payload === "object") {
    const envelope = (payload as { error?: unknown }).error;
    if (envelope && typeof envelope === "object") {
      const candidate = envelope as { code?: unknown; message?: unknown };
      if (typeof candidate.code === "string" && candidate.code.length > 0) {
        code = candidate.code;
      }
      if (typeof candidate.message === "string" && candidate.message.length > 0) {
        message = candidate.message;
      }
    }
  }
  return new ApiError(status, code, message, payload);
}

class AbortMarker {}

export class ApiClient {
  private baseUrl: string;
  private readonly getToken: () => string | null | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(options: ApiClientOptions) {
    this.baseUrl = trimTrailingSlash(options.baseUrl);
    this.getToken = options.getToken;
    const impl = options.fetchImpl ?? globalThis.fetch;
    if (typeof impl !== "function") {
      throw new Error("No fetch implementation available");
    }
    // Wrap so browsers do not receive an unbound `fetch`.
    this.fetchImpl = (input, init) => impl(input, init);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retries = options.retries ?? DEFAULT_RETRIES;
  }

  setBaseUrl(url: string): void {
    this.baseUrl = trimTrailingSlash(url);
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const key = this.dedupeKey(path, options.query);
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    let promise: Promise<T>;
    promise = this.execute<T>("GET", path, undefined, options).finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  post<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.execute<T>(
      "POST",
      path,
      body === undefined ? undefined : JSON.stringify(body),
      options,
    );
  }

  put<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.execute<T>(
      "PUT",
      path,
      body === undefined ? undefined : JSON.stringify(body),
      options,
    );
  }

  patch<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.execute<T>(
      "PATCH",
      path,
      body === undefined ? undefined : JSON.stringify(body),
      options,
    );
  }

  delete<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.execute<T>("DELETE", path, undefined, options);
  }

  upload<T>(path: string, form: FormData, options: UploadOptions = {}): Promise<T> {
    const requestOptions: RequestOptions = { retries: 0 };
    if (options.signal) requestOptions.signal = options.signal;
    return this.execute<T>("POST", path, form, requestOptions);
  }

  async download(path: string, options: UploadOptions = {}): Promise<Response> {
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const init: RequestInit = { method: "GET", headers };
    if (options.signal) init.signal = options.signal;

    let response: Response;
    try {
      response = await this.fetchImpl(this.buildUrl(path), init);
    } catch {
      throw new ApiError(0, "network_error", "Network request failed");
    }
    if (!response.ok) {
      const payload = await readPayload(response);
      throw toApiError(response.status, payload);
    }
    return response;
  }

  private dedupeKey(path: string, query?: QueryParams): string {
    const token = this.getToken() ?? "";
    return `${path}?${serializeQuery(query)}|${token}`;
  }

  private buildUrl(path: string, query?: QueryParams): string {
    const suffix = path.startsWith("/") ? path : `/${path}`;
    const search = serializeQuery(query);
    const url = `${this.baseUrl}${suffix}`;
    return search ? `${url}?${search}` : url;
  }

  private async execute<T>(
    method: string,
    path: string,
    body: string | FormData | undefined,
    options: RequestOptions,
  ): Promise<T> {
    const canRetry = method === "GET" || method === "HEAD";
    const configured = options.retries ?? this.retries;
    const maxRetries = canRetry ? Math.max(0, configured) : 0;
    let lastError: ApiError | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.executeOnce<T>(method, path, body, options);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const retryable =
          error.status >= 500 ||
          (error.status === 0 && error.code === "network_error");
        if (!retryable || attempt >= maxRetries) throw error;
        lastError = error;
        const delay = RETRY_DELAYS_MS[attempt] ?? 900;
        await sleep(delay);
      }
    }

    throw lastError ?? new ApiError(0, "network_error", "Request failed");
  }

  private async executeOnce<T>(
    method: string,
    path: string,
    body: string | FormData | undefined,
    options: RequestOptions,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const { signal } = options;
    const onExternalAbort = () => {
      externallyAborted = true;
      controller.abort();
    };
    if (signal) {
      if (signal.aborted) {
        externallyAborted = true;
        controller.abort();
      } else {
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }

    let rejectAbort!: (reason: unknown) => void;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      rejectAbort = reject;
    });
    const onControllerAbort = () => rejectAbort(new AbortMarker());
    controller.signal.addEventListener("abort", onControllerAbort, {
      once: true,
    });

    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      const token = this.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined && !isFormData(body)) {
        headers["Content-Type"] = "application/json";
      }

      const init: RequestInit = { method, headers, signal: controller.signal };
      if (body !== undefined) init.body = body;

      const response = await Promise.race([
        this.fetchImpl(this.buildUrl(path, options.query), init),
        abortPromise,
      ]);

      const text = await Promise.race([response.text(), abortPromise]);
      let payload: unknown;
      if (text.length > 0) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = text;
        }
      }

      if (!response.ok) throw toApiError(response.status, payload);
      return payload as T;
    } catch (error) {
      if (error instanceof AbortMarker) {
        if (timedOut) {
          throw new ApiError(0, "timeout", "Request timed out");
        }
        if (externallyAborted) {
          throw new ApiError(0, "aborted", "Request aborted");
        }
        throw new ApiError(0, "aborted", "Request aborted");
      }
      if (error instanceof ApiError) throw error;
      throw new ApiError(0, "network_error", "Network request failed");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.signal.removeEventListener("abort", onControllerAbort);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

async function readPayload(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

