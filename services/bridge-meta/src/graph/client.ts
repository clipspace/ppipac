import { GraphApiError } from "../errors.js";

export interface GraphMessageResponse {
  message_id: string;
  recipient_id: string | null;
}

export interface GraphAttachmentInput {
  buffer: Buffer;
  mimeType: string;
  fileName: string | null;
}

export interface GraphClient {
  sendMessage(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GraphMessageResponse>;
  senderAction(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<void>;
  uploadAttachment(
    actorId: string,
    accessToken: string,
    input: GraphAttachmentInput,
  ): Promise<string>;
  deleteMessage(messageId: string, accessToken: string): Promise<void>;
  getNode(
    nodeId: string,
    fields: string,
    accessToken: string,
  ): Promise<Record<string, unknown>>;
}

export interface HttpGraphClientOptions {
  baseUrl: string;
  version: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Small, deliberately boring Graph API client.
 *
 * - Tokens travel in the Authorization header, never in URLs or logs.
 * - Response bodies are never retained: Graph errors can echo user content and
 *   access tokens.
 * - Every call is bounded by a timeout.
 */
export class HttpGraphClient implements GraphClient {
  private readonly baseUrl: string;
  private readonly version: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpGraphClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.version = options.version;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async sendMessage(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GraphMessageResponse> {
    const response = await this.request(
      "POST",
      `${encodeURIComponent(actorId)}/messages`,
      accessToken,
      body,
    );
    const payload = await this.readJson(response);
    const messageId = payload["message_id"];
    if (typeof messageId !== "string" || messageId.length === 0) {
      throw new GraphApiError(response.status, null, null);
    }
    const recipientId = payload["recipient_id"];
    return {
      message_id: messageId,
      recipient_id: typeof recipientId === "string" ? recipientId : null,
    };
  }

  async senderAction(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<void> {
    const response = await this.request(
      "POST",
      `${encodeURIComponent(actorId)}/messages`,
      accessToken,
      body,
    );
    await this.discard(response);
  }

  async uploadAttachment(
    actorId: string,
    accessToken: string,
    input: GraphAttachmentInput,
  ): Promise<string> {
    const form = new FormData();
    const mime = input.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
    const extension =
      ({
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "video/mp4": "mp4",
        "video/quicktime": "mov",
        "video/webm": "webm",
        "audio/mpeg": "mp3",
        "audio/ogg": "ogg",
        "audio/mp4": "m4a",
        "audio/x-m4a": "m4a",
        "application/pdf": "pdf",
      } as Record<string, string>)[mime] ?? "bin";
    const rawName = input.fileName?.trim() ?? "";
    const uploadName =
      rawName === "" || rawName.toLowerCase() === "file"
        ? `file.${extension}`
        : rawName.includes(".")
          ? rawName
          : `${rawName}.${extension}`;
    form.append(
      "filedata",
      new Blob([new Uint8Array(input.buffer)], { type: input.mimeType }),
      uploadName,
    );
    form.append("is_reusable", "true");

    const response = await this.requestForm(
      `${encodeURIComponent(actorId)}/attachments`,
      accessToken,
      form,
    );
    const payload = await this.readJson(response);
    const attachmentId = payload["attachment_id"] ?? payload["id"];
    if (typeof attachmentId !== "string" || attachmentId.length === 0) {
      throw new GraphApiError(response.status, null, null);
    }
    return attachmentId;
  }

  async deleteMessage(messageId: string, accessToken: string): Promise<void> {
    const response = await this.request(
      "DELETE",
      encodeURIComponent(messageId),
      accessToken,
    );
    await this.discard(response);
  }

  async getNode(
    nodeId: string,
    fields: string,
    accessToken: string,
  ): Promise<Record<string, unknown>> {
    const response = await this.request(
      "GET",
      encodeURIComponent(nodeId),
      accessToken,
      undefined,
      { fields },
    );
    return this.readJson(response);
  }

  private url(path: string, query?: Record<string, string>): string {
    const url = new URL(
      `${this.baseUrl}/${encodeURIComponent(this.version)}/${path}`,
    );
    if (query !== undefined) {
      for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }

  private async request(
    method: string,
    path: string,
    accessToken: string,
    body?: Record<string, unknown>,
    query?: Record<string, string>,
  ): Promise<Response> {
    return this.send(
      this.url(path, query),
      {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
  }

  private async requestForm(
    path: string,
    accessToken: string,
    form: FormData,
  ): Promise<Response> {
    return this.send(this.url(path), {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
      body: form,
    });
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new GraphApiError(0, null, null);
    }
    if (!response.ok) {
      const meta = await this.readErrorMeta(response);
      throw new GraphApiError(response.status, meta.code, meta.subcode);
    }
    return response;
  }

  private async readJson(response: Response): Promise<Record<string, unknown>> {
    try {
      const value = (await response.json()) as unknown;
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // Fall through to the generic error below.
    }
    throw new GraphApiError(response.status, null, null);
  }

  private async discard(response: Response): Promise<void> {
    try {
      await response.arrayBuffer();
    } catch {
      // The request succeeded; the body is irrelevant.
    }
  }

  private async readErrorMeta(
    response: Response,
  ): Promise<{ code: number | null; subcode: number | null }> {
    try {
      const value = (await response.json()) as unknown;
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        const error = (value as Record<string, unknown>)["error"];
        if (
          typeof error === "object" &&
          error !== null &&
          !Array.isArray(error)
        ) {
          const record = error as Record<string, unknown>;
          return {
            code: typeof record["code"] === "number" ? record["code"] : null,
            subcode:
              typeof record["error_subcode"] === "number"
                ? record["error_subcode"]
                : null,
          };
        }
      }
    } catch {
      // Ignore a non-JSON error body.
    }
    return { code: null, subcode: null };
  }
}
