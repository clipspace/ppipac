import { BridgeUnavailableError, InternalError } from "./errors.js";
import type { MediaKind, MediaRef } from "./types.js";

export interface FetchedMedia {
  buffer: Buffer;
  contentType: string;
}

export interface UploadMediaInput {
  buffer: Buffer;
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  viewOnce: boolean;
  voiceNote?: boolean;
}

/** Server media endpoints the bridge depends on. */
export interface MediaClient {
  fetchMedia(baseUrl: string, accountId: string, mediaId: string): Promise<FetchedMedia>;
  uploadMedia(baseUrl: string, accountId: string, input: UploadMediaInput): Promise<MediaRef>;
}

export interface HttpMediaClientOptions {
  token: string;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Thin client for the Rust server's internal account media endpoints. The
 * server encrypts media at rest; the bridge only handles plaintext over
 * loopback (inbound uploads and outbound attachment downloads).
 */
export class HttpMediaClient implements MediaClient {
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpMediaClientOptions) {
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? 67_108_864;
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
    const declared = Number.parseInt(response.headers.get("content-length") ?? "", 10);
    if (Number.isFinite(declared) && declared > this.maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      throw new BridgeUnavailableError("media exceeds the configured size limit", 502);
    }
    const buffer = await readBoundedBody(response, this.maxBytes);
    return { buffer, contentType };
  }

  async uploadMedia(
    baseUrl: string,
    accountId: string,
    input: UploadMediaInput,
  ): Promise<MediaRef> {
    if (input.buffer.byteLength > this.maxBytes) {
      throw new BridgeUnavailableError("media exceeds the configured size limit", 502);
    }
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
    if (input.width !== null && input.width !== undefined) {
      form.append("width", String(input.width));
    }
    if (input.height !== null && input.height !== undefined) {
      form.append("height", String(input.height));
    }
    if (input.durationMs !== null && input.durationMs !== undefined) {
      form.append("duration_ms", String(input.durationMs));
    }
    form.append("view_once", input.viewOnce ? "true" : "false");
    const voiceNote = input.voiceNote ?? (input.kind === "voice" ? true : undefined);
    if (voiceNote !== undefined) {
      form.append("voice_note", voiceNote ? "true" : "false");
    }

    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/media`,
      { method: "POST", body: form },
      "upload media",
    );
    if (!response.ok) {
      const detail = await responseErrorDetail(response);
      throw new BridgeUnavailableError(`failed to upload media (${detail})`, 502);
    }

    const body = await this.readJson(response, "upload media");
    const media = isRecord(body) && isRecord(body["media"]) ? body["media"] : body;
    const ref = toMediaRef(media, input, this.maxBytes);
    if (ref === null) throw new InternalError("invalid media upload response");
    return ref;
  }

  private async request(
    url: string,
    init: RequestInit,
    action: string,
  ): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        headers: {
          authorization: `Bearer ${this.token}`,
          "x-bridge-token": this.token,
          ...(init.headers ?? {}),
        },
        // The token must never follow a redirect to another origin.
        redirect: "error",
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

/**
 * Read a response body with a hard byte cap even when Content-Length is
 * missing or the response is chunked. Cancels the stream as soon as the cap
 * is crossed so a hostile/huge attachment cannot exhaust memory.
 */
async function readBoundedBody(response: Response, maxBytes: number): Promise<Buffer> {
  if (response.body === null) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new BridgeUnavailableError("media exceeds the configured size limit", 502);
    }
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BridgeUnavailableError("media exceeds the configured size limit", 502);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore release errors
    }
  }
  return Buffer.concat(chunks, total);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MEDIA_KINDS = new Set(["image", "video", "audio", "voice", "document", "sticker"]);

function toMediaRef(
  value: unknown,
  input: UploadMediaInput,
  maxBytes: number,
): MediaRef | null {
  if (!isRecord(value)) return null;
  if (typeof value["id"] !== "string" || value["id"].length === 0 || value["id"].length > 512) {
    return null;
  }
  if (
    value["kind"] !== undefined &&
    (typeof value["kind"] !== "string" || !MEDIA_KINDS.has(value["kind"]))
  ) {
    return null;
  }
  const kind = typeof value["kind"] === "string"
    ? (value["kind"] as MediaKind)
    : input.kind;
  const mime =
    typeof value["mime_type"] === "string" && value["mime_type"].length <= 256
      ? value["mime_type"]
      : input.mimeType;
  const size =
    typeof value["size_bytes"] === "number" && Number.isFinite(value["size_bytes"]) && value["size_bytes"] >= 0
      ? value["size_bytes"]
      : input.buffer.byteLength;
  if (size > maxBytes) return null;
  const voiceNote = input.voiceNote ?? (input.kind === "voice" ? true : undefined);
  return {
    id: value["id"],
    kind,
    mime_type: mime,
    file_name:
      typeof value["file_name"] === "string" && value["file_name"].length <= 1_024
        ? value["file_name"]
        : input.fileName,
    size_bytes: size,
    width: typeof value["width"] === "number" && Number.isFinite(value["width"])
      ? value["width"]
      : (input.width ?? null),
    height: typeof value["height"] === "number" && Number.isFinite(value["height"])
      ? value["height"]
      : (input.height ?? null),
    duration_ms: typeof value["duration_ms"] === "number" && Number.isFinite(value["duration_ms"])
      ? value["duration_ms"]
      : (input.durationMs ?? null),
    thumbnail_available: value["thumbnail_available"] === true,
    ...(typeof value["voice_note"] === "boolean"
      ? { voice_note: value["voice_note"] }
      : voiceNote !== undefined
        ? { voice_note: voiceNote }
        : {}),
  };
}

const MAX_ERROR_BODY_BYTES = 2_048;
const MAX_ERROR_CODE_CHARS = 64;
const MAX_ERROR_MESSAGE_CHARS = 180;

function sanitizeErrorText(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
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
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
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

/** Build a safe bounded detail from the server's error envelope. */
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
  const message = sanitizeErrorText(envelope["message"], MAX_ERROR_MESSAGE_CHARS);
  const parts = [status];
  if (code !== null) parts.push(code);
  if (message !== null) parts.push(message);
  return parts.join(": ");
}
