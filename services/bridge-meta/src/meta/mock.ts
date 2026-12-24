import type { Capabilities, MetaSource } from "../types.js";
import { MockGraphClient } from "../graph/mock.js";
import type {
  AdapterSessionContext,
  MetaAdapter,
  MetaSession,
  MetaSessionStopOptions,
} from "./session.js";
import {
  BaseMetaSession,
  mockEchoMessageId,
} from "./session.js";
import {
  FACEBOOK_CAPABILITIES,
  INSTAGRAM_CAPABILITIES,
} from "./capabilities.js";
import type { SendRequest, SendResult } from "../types.js";
import type { IncomingMessage } from "./normalize.js";

const ECHO_DELAY_MS = 50;

/**
 * Mock Meta adapter enabled with MOCK_BRIDGES=1. It accepts the same
 * credentials and webhook payloads as the real adapter, but never touches the
 * Graph API. Sent text is echoed back after 50 ms; sent polls are echoed as a
 * reply `1` so local poll vote parsing can be exercised end to end.
 */
export class MockMetaAdapter implements MetaAdapter {
  readonly name = "mock";
  readonly source: MetaSource;
  readonly capabilities: Capabilities;

  constructor(source: MetaSource) {
    this.source = source;
    this.capabilities =
      source === "facebook" ? FACEBOOK_CAPABILITIES : INSTAGRAM_CAPABILITIES;
  }

  createSession(context: AdapterSessionContext): MetaSession {
    return new MockMetaSession({
      ...context,
      source: this.source,
      graph: new MockGraphClient(),
      capabilities: this.capabilities,
      adapterName: this.name,
    });
  }
}

class MockMetaSession extends BaseMetaSession {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  protected override async initialize(): Promise<void> {
    const fallback =
      this.source === "facebook"
        ? "mock-facebook-page"
        : "mock-instagram-account";
    this.remoteId =
      (this.source === "facebook"
        ? this.credentials().page_id
        : (this.credentials().ig_user_id ?? this.credentials().page_id)) ??
      fallback;
    this.displayName =
      this.credentials().display_name ??
      (this.source === "facebook"
        ? "Mock Facebook Page"
        : "Mock Instagram Account");
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const result = await super.send(request);
    const text =
      request.poll !== null
        ? "1"
        : request.text !== null && request.text !== ""
          ? request.text
          : null;
    if (text === null) return result;

    const event: IncomingMessage = {
      kind: "message",
      chat_id: request.remote_id,
      sender_id: request.remote_id,
      timestamp: new Date().toISOString(),
      message_id: mockEchoMessageId(),
      direction: "incoming",
      text,
      attachments: [],
      reply_to: request.poll === null ? null : result.remote_message_id,
      quick_reply_payload: null,
      is_echo: false,
      view_once: false,
      ephemeral: false,
    };

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.handleWebhookEntry({
        remote_id: this.remoteId ?? request.remote_id,
        source: this.source,
        events: [event],
      });
    }, ECHO_DELAY_MS);
    timer.unref?.();
    this.timers.add(timer);

    return result;
  }

  override async stop(options: MetaSessionStopOptions = {}): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    await super.stop(options);
  }
}
