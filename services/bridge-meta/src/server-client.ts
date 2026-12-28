import { BridgeUnavailableError, InternalError } from "./errors.js";
import type { MediaKind, MediaRef } from "./types.js";
import { isRecord } from "./validation.js";

export interface FetchedMedia {
  buffer: Buffer;
  contentType: string;
}

export interface UploadMediaInput {
  buffer: Buffer;
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  viewOnce: boolean;
  voiceNote?: boolean;
}

export interface InstagramSessionUpdateResult {
  updated: boolean;
  /** Stable reason when `updated` is false (`unchanged`, `stale_version`). */
  reason?: string;
  /** Server generation after the attempt (new on success, current on conflict). */
  credentialsVersion?: number;
}

export interface InstagramCredentialsSnapshot {
  session: string | null;
  credentialsVersion: number;
}

/** Server endpoints the bridge depends on. Implemented by `HttpServerClient`. */
export interface ServerClient {
  fetchMedia(
    baseUrl: string,
    accountId: string,
    mediaId: string,
  ): Promise<FetchedMedia>;
  uploadMedia(
    baseUrl: string,
    accountId: string,
    input: UploadMediaInput,
  ): Promise<MediaRef>;
  /**
   * Persist a rotated Instagram user-session state on the server. `baseVersion`
   * is the credentials generation the bridge last saw; the server applies the
   * update only when it still matches, so an old session cannot overwrite a
   * newer login.
   */
  updateInstagramSession?(
    baseUrl: string,
    accountId: string,
    session: string,
    baseVersion: number,
  ): Promise<InstagramSessionUpdateResult>;
  /** Read the current stored Instagram session and its generation. */
  fetchInstagramCredentials?(
    baseUrl: string,
    accountId: string,
  ): Promise<InstagramCredentialsSnapshot>;
}

export interface ServerClientOptions {
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Thin client for the Rust server's `/internal/*` media endpoints. Credentials
 * are never fetched here: the server passes them at start over loopback.
 */
export class HttpServerClient implements ServerClient {
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ServerClientOptions) {
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async fetchMedia(
    baseUrl: string,
    accountId: string,
    mediaId: string,
  ): Promise<FetchedMedia> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/media/${encodeURIComponent(mediaId)}`,
      { method: "GET" },
      "fetch media",
    );
    if (!response.ok) {
      throw new BridgeUnavailableError("failed to fetch media", 502);
    }
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ||
      "application/octet-stream";
    const buffer = Buffer.from(await response.arrayBuffer());
    return { buffer, contentType };
  }

  async uploadMedia(
    baseUrl: string,
    accountId: string,
    input: UploadMediaInput,
  ): Promise<MediaRef> {
    const form = new FormData();
    const uploadName = uploadFileName(input.fileName, input.mimeType);
    form.append(
      "file",
      new Blob([new Uint8Array(input.buffer)], { type: input.mimeType }),
      uploadName,
    );
    form.append("kind", input.kind);
    form.append("mime_type", input.mimeType);
    form.append("file_name", uploadName);
    if (input.width !== null) form.append("width", String(input.width));
    if (input.height !== null) form.append("height", String(input.height));
    if (input.durationMs !== null) {
      form.append("duration_ms", String(input.durationMs));
    }
    form.append("view_once", input.viewOnce ? "true" : "false");
    if (input.voiceNote !== undefined) {
      form.append("voice_note", input.voiceNote ? "true" : "false");
    }

    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/media`,
      { method: "POST", body: form },
      "upload media",
    );
    if (!response.ok) {
      const detail = await responseErrorDetail(response);
      throw new BridgeUnavailableError(
        `failed to upload media (${detail})`,
        502,
      );
    }

    const body = await this.readJson(response, "upload media");
    if (!isRecord(body) || !isRecord(body["media"])) {
      throw new InternalError("invalid media upload response");
    }
    const media = body["media"];
    if (typeof media["id"] !== "string" || typeof media["kind"] !== "string") {
      throw new InternalError("invalid media upload response");
    }
    return media as unknown as MediaRef;
  }

  async updateInstagramSession(
    baseUrl: string,
    accountId: string,
    session: string,
    baseVersion: number,
  ): Promise<InstagramSessionUpdateResult> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/instagram/credentials`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session, base_version: baseVersion }),
      },
      "update Instagram session",
    );
    if (!response.ok) {
      // 423 means the vault is locked: the bridge must keep the rotated state
      // locally and replay it on the next unlock instead of dropping it.
      throw new BridgeUnavailableError(
        "failed to update Instagram session",
        response.status === 423 ? 423 : 502,
      );
    }
    const body = await this.readJson(response, "update Instagram session");
    if (!isRecord(body) || typeof body["updated"] !== "boolean") {
      throw new InternalError("invalid Instagram session update response");
    }
    const reason =
      typeof body["reason"] === "string" && body["reason"] !== ""
        ? body["reason"]
        : undefined;
    const rawVersion = body["credentials_version"];
    const credentialsVersion =
      typeof rawVersion === "number" &&
      Number.isInteger(rawVersion) &&
      rawVersion >= 0
        ? rawVersion
        : undefined;
    return {
      updated: body["updated"],
      ...(reason === undefined ? {} : { reason }),
      ...(credentialsVersion === undefined ? {} : { credentialsVersion }),
    };
  }

  async fetchInstagramCredentials(
    baseUrl: string,
    accountId: string,
  ): Promise<InstagramCredentialsSnapshot> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/instagram/credentials`,
      { method: "GET" },
      "fetch Instagram session",
    );
    if (!response.ok) {
      throw new BridgeUnavailableError(
        "failed to fetch Instagram session",
        502,
      );
    }
    const body = await this.readJson(response, "fetch Instagram session");
    if (!isRecord(body)) {
      throw new InternalError("invalid Instagram session response");
    }
    const rawSession = body["session"];
    if (rawSession !== null && typeof rawSession !== "string") {
      throw new InternalError("invalid Instagram session response");
    }
    const rawVersion = body["credentials_version"];
    const credentialsVersion =
      typeof rawVersion === "number" &&
      Number.isInteger(rawVersion) &&
      rawVersion >= 0
        ? rawVersion
        : 0;
    return {
      session: rawSession,
      credentialsVersion,
    };
  }

  private async request(
    url: string,
    init: RequestInit,
    action: string,
  ): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        redirect: "error",
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new BridgeUnavailableError(`failed to ${action}`, 502);
    }
  }

  private async readJson(response: Response, action: string): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new BridgeUnavailableError(`failed to ${action}: invalid JSON`, 502);
    }
  }
}


const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/3gpp": "3gp",
  "video/3g2": "3g2",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/octet-stream": "bin",
};

/** Give multipart uploads a real MIME-derived filename instead of `"file"`. */
export function uploadFileName(
  fileName: string | null | undefined,
  mimeType: string,
): string {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = MIME_EXTENSIONS[mime] ?? "bin";
  const trimmed = fileName?.trim() ?? "";
  if (trimmed === "" || trimmed.toLowerCase() === "file") {
    return `file.${extension}`;
  }
  const last = trimmed.split("/").pop() ?? trimmed;
  const dot = last.lastIndexOf(".");
  if (dot > 0 && dot < last.length - 1) return last;
  return `${last}.${extension}`;
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

const MAX_ERROR_BODY_BYTES = 2_048;
const MAX_ERROR_CODE_CHARS = 64;
const MAX_ERROR_MESSAGE_CHARS = 180;

/** Keep server error details short, single-line and bounded for logs. */
function sanitizeErrorText(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return cleaned.length > maxChars
    ? `${cleaned.slice(0, maxChars - 1)}…`
    : cleaned;
}

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - bytes;
      const chunk =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
      if (bytes >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    text += decoder.decode();
  } catch {
    // A broken error body must not hide the HTTP status.
  }
  return text;
}

/**
 * Build a safe "HTTP status: code: message" detail from an error envelope.
 * Only bounded `error.code` / `error.message` are kept; arbitrary body fields,
 * tokens and cookies are never included.
 */
async function responseErrorDetail(response: Response): Promise<string> {
  const status = `HTTP ${response.status}`;
  const text = await readBoundedResponseText(response, MAX_ERROR_BODY_BYTES);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return status;
  }
  if (!isRecord(parsed)) return status;
  const envelope = isRecord(parsed["error"]) ? parsed["error"] : parsed;
  const code = sanitizeErrorText(envelope["code"], MAX_ERROR_CODE_CHARS);
  const message = sanitizeErrorText(
    envelope["message"],
    MAX_ERROR_MESSAGE_CHARS,
  );
  const parts = [status];
  if (code !== null) parts.push(code);
  if (message !== null) parts.push(message);
  return parts.join(": ");
}
