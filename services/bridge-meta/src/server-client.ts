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
  /** Persist a rotated Instagram user-session state on the server. */
  updateInstagramSession?(
    baseUrl: string,
    accountId: string,
    session: string,
  ): Promise<{ updated: boolean }>;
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

  async updateInstagramSession(
    baseUrl: string,
    accountId: string,
    session: string,
  ): Promise<{ updated: boolean }> {
    const response = await this.request(
      `${trimBase(baseUrl)}/internal/accounts/${encodeURIComponent(accountId)}/instagram/credentials`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session }),
      },
      "update Instagram session",
    );
    if (!response.ok) {
      throw new BridgeUnavailableError(
        "failed to update Instagram session",
        502,
      );
    }
    const body = await this.readJson(response, "update Instagram session");
    if (!isRecord(body) || typeof body["updated"] !== "boolean") {
      throw new InternalError("invalid Instagram session update response");
    }
    return { updated: body["updated"] };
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

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}
