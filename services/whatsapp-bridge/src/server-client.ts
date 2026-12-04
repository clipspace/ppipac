import { BridgeUnavailableError, InternalError, LockedError } from "./errors.js";
import type { MediaKind, MediaRef } from "./types.js";
import { isAllowedBridgeUrl } from "./urls.js";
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
  /** Audio only: push-to-talk voice note flag. */
  voiceNote?: boolean;
  /**
   * Audio only: waveform peaks normalised to 0-100. The server parses this
   * field with `serde_json::from_str::<Vec<u32>>`, so it is serialized as a
   * JSON array (never base64).
   */
  waveform?: number[] | null;
}

/** Server endpoints the bridge depends on. Implemented by `ServerClient`. */
export interface ServerClient {
  getCreds(baseUrl: string, userId: string): Promise<unknown | null>;
  saveCreds(baseUrl: string, userId: string, creds: unknown): Promise<void>;
  deleteCreds(baseUrl: string, userId: string): Promise<void>;
  fetchMedia(baseUrl: string, userId: string, mediaId: string): Promise<FetchedMedia>;
  uploadMedia(baseUrl: string, userId: string, input: UploadMediaInput): Promise<MediaRef>;
}

export interface ServerClientOptions {
  token: string;
  /** Exact non-loopback origins allowed to receive the bridge token. */
  allowedOrigins?: string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Thin client for the Rust server's `/internal/*` endpoints. The bridge never
 * sees a DEK: credentials and media cross loopback as plaintext while a
 * session is active, and the server encrypts them at rest.
 */
export class HttpServerClient implements ServerClient {
  private readonly token: string;
  private readonly allowedOrigins: string[];
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ServerClientOptions) {
    this.token = options.token;
    this.allowedOrigins = options.allowedOrigins ?? [];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getCreds(baseUrl: string, userId: string): Promise<unknown | null> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/users/${encodeURIComponent(userId)}/whatsapp/creds`,
      { method: "GET" },
      "load WhatsApp credentials",
    );

    if (response.status === 404) return null;
    if (response.status === 423) throw new LockedError();
    if (!response.ok) {
      throw new BridgeUnavailableError("failed to load WhatsApp credentials", 502);
    }

    const body = await this.readJson(response, "load WhatsApp credentials");
    if (!isRecord(body)) {
      throw new BridgeUnavailableError("invalid WhatsApp credentials response", 502);
    }
    if ("creds" in body) return decodeCreds(body["creds"]);
    if ("creds_b64" in body) return decodeCreds(body["creds_b64"]);
    // Tolerate a bare credentials object from early server builds.
    return body;
  }

  async saveCreds(baseUrl: string, userId: string, creds: unknown): Promise<void> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/users/${encodeURIComponent(userId)}/whatsapp/creds`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creds }),
      },
      "save WhatsApp credentials",
    );
    if (!response.ok) {
      throw new BridgeUnavailableError("failed to save WhatsApp credentials", 502);
    }
  }

  async deleteCreds(baseUrl: string, userId: string): Promise<void> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/users/${encodeURIComponent(userId)}/whatsapp/creds`,
      { method: "DELETE" },
      "delete WhatsApp credentials",
    );
    if (!response.ok && response.status !== 404) {
      throw new BridgeUnavailableError("failed to delete WhatsApp credentials", 502);
    }
  }

  async fetchMedia(
    baseUrl: string,
    userId: string,
    mediaId: string,
  ): Promise<FetchedMedia> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/users/${encodeURIComponent(userId)}/media/${encodeURIComponent(mediaId)}`,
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
    userId: string,
    input: UploadMediaInput,
  ): Promise<MediaRef> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(input.buffer)], { type: input.mimeType }),
      input.fileName ?? "file",
    );
    form.append("kind", input.kind);
    form.append("mime_type", input.mimeType);
    if (input.fileName !== null) form.append("file_name", input.fileName);
    if (input.width !== null) form.append("width", String(input.width));
    if (input.height !== null) form.append("height", String(input.height));
    if (input.durationMs !== null) form.append("duration_ms", String(input.durationMs));
    form.append("view_once", input.viewOnce ? "true" : "false");
    if (input.voiceNote !== undefined) {
      form.append("voice_note", input.voiceNote ? "true" : "false");
    }
    if (input.waveform !== undefined && input.waveform !== null) {
      form.append("waveform", JSON.stringify(input.waveform));
    }

    const response = await this.request(
      `${trimBase(baseUrl)}/internal/users/${encodeURIComponent(userId)}/media`,
      { method: "POST", body: form },
      "upload media",
    );
    if (!response.ok) {
      throw new BridgeUnavailableError("failed to upload media", 502);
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

  private async request(
    url: string,
    init: RequestInit,
    action: string,
  ): Promise<Response> {
    if (!isAllowedBridgeUrl(url, this.allowedOrigins)) {
      // Never attach the bearer token to a caller-supplied external origin.
      throw new BridgeUnavailableError(
        `refusing to ${action} against a non-allowlisted URL`,
        502,
      );
    }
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

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function decodeCreds(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new BridgeUnavailableError("empty WhatsApp credentials payload", 502);
  }
  try {
    return JSON.parse(Buffer.from(trimmed, "base64").toString("utf8")) as unknown;
  } catch {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      throw new BridgeUnavailableError("invalid WhatsApp credentials payload", 502);
    }
  }
}
