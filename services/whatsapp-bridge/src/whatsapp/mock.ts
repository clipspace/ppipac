import { randomUUID } from "node:crypto";

import type { LoggerLike } from "../events.js";
import {
  BadRequestError,
  BridgeUnavailableError,
  safeErrorMessage,
} from "../errors.js";
import type {
  BridgeEventPayload,
  BridgeMessage,
  DeleteRequest,
  EditRequest,
  MediaRef,
  MessageEventData,
  QrEventData,
  ReadRequest,
  SendRequest,
  SendResult,
  TypingRequest,
  WhatsAppStatus,
} from "../types.js";
import type {
  SessionContext,
  WhatsAppAdapter,
  WhatsAppSession,
} from "./adapter.js";
import { chatKindFromJid, nowRfc3339 } from "./normalize.js";

/** How long the fake adapter pretends to take to pair. */
const CONNECT_DELAY_MS = 1_000;
/** How long before the fake adapter echoes a sent message back. */
const ECHO_DELAY_MS = 300;
const MOCK_PHONE_NUMBER = "+15550000000";

/**
 * In-process stand-in for Baileys, enabled with `MOCK_WHATSAPP=1`.
 *
 * It emits a QR event, connects after roughly a second, and echoes sent
 * messages back as incoming events. This exercises the HTTP routes, event
 * delivery, reconnect bookkeeping, and credentials flow without a phone.
 */
export class MockWhatsAppAdapter implements WhatsAppAdapter {
  readonly name = "mock";

  createSession(context: SessionContext): WhatsAppSession {
    return new MockSession(context);
  }
}

export { MockWhatsAppAdapter as MockAdapter };

class MockSession implements WhatsAppSession {
  private readonly logger: LoggerLike;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private statusValue: WhatsAppStatus = {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    updated_at: nowRfc3339(),
  };
  private running = false;

  constructor(private readonly context: SessionContext) {
    this.logger =
      context.logger.child?.({ module: "mock-whatsapp" }) ?? context.logger;
  }

  status(): WhatsAppStatus {
    return { ...this.statusValue };
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.clearTimers();

    this.setStatus({
      state: "pairing",
      phone_number: null,
      last_error: null,
    });
    const qr: QrEventData = {
      qr: `mock-whatsapp-qr-${this.context.userId}`,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    };
    try {
      this.context.callbacks.onQr(qr);
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit QR",
      );
    }

    this.later(() => {
      if (!this.running) return;
      this.setStatus({
        state: "connected",
        phone_number: MOCK_PHONE_NUMBER,
        last_error: null,
      });
    }, CONNECT_DELAY_MS);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.clearTimers();
    this.setStatus({
      state: "disconnected",
      phone_number: null,
      last_error: null,
    });
  }

  async logout(): Promise<void> {
    await this.stop();
  }

  async send(request: SendRequest): Promise<SendResult> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    if (request.text === null && request.media === null) {
      throw new BadRequestError("text or media is required");
    }

    const remoteMessageId = `mock-${randomUUID()}`;
    // The echo simulates an inbound message, so it must not reuse the sender's
    // remote id: the server deduplicates messages by (chat, remote_id).
    const echoMessageId = `mock-echo-${randomUUID()}`;
    const timestamp = nowRfc3339();

    this.later(() => {
      if (!this.running) return;
      this.emit({
        type: "message",
        data: buildEcho(request, echoMessageId, timestamp),
      });
    }, ECHO_DELAY_MS);

    return { remote_message_id: remoteMessageId, timestamp };
  }

  async edit(_request: EditRequest): Promise<void> {
    // The fake adapter has no durable message store to edit.
  }

  async delete(_request: DeleteRequest): Promise<void> {
    // The fake adapter has no durable message store to delete from.
  }

  async read(_request: ReadRequest): Promise<void> {
    // Receipts are not simulated.
  }

  async typing(_request: TypingRequest): Promise<void> {
    // Presence is not simulated.
  }

  private emit(event: BridgeEventPayload): void {
    try {
      this.context.callbacks.onEvent(event);
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit event",
      );
    }
  }

  private setStatus(next: {
    state: WhatsAppStatus["state"];
    phone_number: string | null;
    last_error: string | null;
  }): void {
    this.statusValue = {
      state: next.state,
      connected: next.state === "connected",
      phone_number: next.phone_number,
      last_error: next.last_error,
      updated_at: nowRfc3339(),
    };
    try {
      this.context.callbacks.onStatus({ ...this.statusValue });
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit status",
      );
    }
  }

  private later(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, delayMs);
    timer.unref?.();
    this.timers.add(timer);
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}

function buildEcho(
  request: SendRequest,
  remoteMessageId: string,
  timestamp: string,
): MessageEventData {
  const media = request.media === null ? undefined : mockMediaRef(request);
  const message: BridgeMessage = {
    remote_id: remoteMessageId,
    sender_remote_id: request.remote_id,
    sender_name: "Mock contact",
    timestamp,
    direction: "incoming",
    kind: request.media?.kind ?? "text",
    view_once: request.view_once || (request.media?.view_once ?? false),
    ...(request.text !== null ? { text: request.text } : {}),
    ...(media !== undefined ? { media } : {}),
    ...(request.reply_to_remote_id !== null
      ? { reply_to_remote_id: request.reply_to_remote_id }
      : {}),
    status: "delivered",
  };

  return {
    chat: {
      remote_id: request.remote_id,
      title: request.remote_id,
      kind: chatKindFromJid(request.remote_id),
    },
    message,
    raw_metadata: { source: "mock" },
  };
}

function mockMediaRef(request: SendRequest): MediaRef {
  const media = request.media;
  if (media === null) {
    throw new Error("mock media ref requested without media");
  }
  return {
    id: media.id,
    kind: media.kind,
    mime_type: media.mime_type,
    file_name: media.file_name,
    size_bytes: 0,
    width: null,
    height: null,
    duration_ms: null,
    thumbnail_available: false,
  };
}
