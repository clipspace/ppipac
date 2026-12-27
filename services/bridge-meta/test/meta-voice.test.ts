import { describe, expect, it, vi } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { FacebookMessengerAdapter } from "../src/meta/facebook.js";
import { normalizeEntry } from "../src/meta/normalize.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { GraphClient } from "../src/graph/client.js";
import { BridgeUnavailableError } from "../src/errors.js";
import type { ServerClient, UploadMediaInput } from "../src/server-client.js";
import type { BridgeEventPayload, MediaRef } from "../src/types.js";
import {
  FACEBOOK_ACCOUNT_ID,
  USER_ID,
  facebookCredentials,
  testConfig,
} from "./helpers.js";

function sessionContext(server: ServerClient, events: BridgeEventPayload[]) {
  const graph: GraphClient = {
    sendMessage: async () => ({ message_id: "out", recipient_id: "psid-1" }),
    senderAction: async () => {},
    uploadAttachment: async () => "attachment",
    deleteMessage: async () => {},
    getNode: async () => ({ id: "psid-1", name: "Alice" }),
  };
  const adapter = new FacebookMessengerAdapter({
    graphFactory: () => graph,
  });
  const config = testConfig({ mockBridges: false });
  return {
    adapter,
    context: {
      accountId: FACEBOOK_ACCOUNT_ID,
      userId: USER_ID,
      source: "facebook",
      eventUrl: "http://127.0.0.1:9/events",
      internalBaseUrl: "http://127.0.0.1:9",
      credentials: parseCredentials(facebookCredentials(), config),
      config,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      server,
      callbacks: {
        onEvent: (event) => events.push(event),
        onStatus: () => {},
      },
    },
  };
}

function voiceEntry() {
  return normalizeEntry(
    {
      id: "page-1",
      messaging: [
        {
          sender: { id: "psid-1" },
          recipient: { id: "page-1" },
          timestamp: 1_700_000_000_000,
          message: {
            mid: "mid-voice",
            attachments: [
              {
                type: "voice",
                payload: {
                  url: "https://scontent.xx.fbcdn.net/voice.mp4",
                  mime_type: "audio/mp4",
                },
              },
            ],
          },
        },
      ],
    },
    "facebook",
  );
}

describe("Meta voice attachment ingest", () => {
  it("uploads Meta voice attachments as audio with voice_note and emits kind voice", async () => {
    const uploads: UploadMediaInput[] = [];
    const events: BridgeEventPayload[] = [];
    const server: ServerClient = {
      fetchMedia: async () => ({ buffer: Buffer.from([1]), contentType: "audio/mp4" }),
      uploadMedia: async (_base, _account, input): Promise<MediaRef> => {
        uploads.push(input);
        return {
          id: "media-voice",
          kind: input.kind,
          mime_type: input.mimeType,
          file_name: input.fileName,
          size_bytes: input.buffer.byteLength,
          width: null,
          height: null,
          duration_ms: null,
          thumbnail_available: false,
          voice_note: true,
        };
      },
    };
    const { adapter, context } = sessionContext(server, events);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mp4" },
      }),
    );
    try {
      const entry = voiceEntry();
      if (entry === null) throw new Error("normalized entry missing");
      await adapter.createSession(context).handleWebhookEntry(entry);
    } finally {
      fetchSpy.mockRestore();
    }

    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({
      kind: "audio",
      voiceNote: true,
    });
    const messageEvent = events.find((event) => event.type === "message");
    if (messageEvent === undefined || messageEvent.type !== "message") {
      throw new Error("missing message event");
    }
    expect(messageEvent.data.message).toMatchObject({
      remote_id: "mid-voice",
      kind: "voice",
      media: expect.objectContaining({ id: "media-voice" }),
    });
    expect(messageEvent.data.message).not.toHaveProperty("text");
    expect(messageEvent.data.raw_metadata).toMatchObject({
      attachment_type: "voice",
    });
  });

  it("uses the honest voice label when Meta voice archive fails", async () => {
    const events: BridgeEventPayload[] = [];
    const server: ServerClient = {
      fetchMedia: async () => ({ buffer: Buffer.from([1]), contentType: "audio/mp4" }),
      uploadMedia: async () => {
        throw new BridgeUnavailableError(
          "failed to upload media (HTTP 400: bad_request: media kind does not match the MIME type)",
          502,
        );
      },
    };
    const { adapter, context } = sessionContext(server, events);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mp4" },
      }),
    );
    try {
      const entry = voiceEntry();
      if (entry === null) throw new Error("normalized entry missing");
      await adapter.createSession(context).handleWebhookEntry(entry);
    } finally {
      fetchSpy.mockRestore();
    }

    const messageEvent = events.find((event) => event.type === "message");
    if (messageEvent === undefined || messageEvent.type !== "message") {
      throw new Error("missing message event");
    }
    expect(messageEvent.data.message).toMatchObject({
      remote_id: "mid-voice:unavailable",
      kind: "text",
      text: "🎙 Voice message",
    });
    expect(messageEvent.data.message.text).not.toContain(
      "could not be archived",
    );
    expect(messageEvent.data.raw_metadata).toMatchObject({
      attachment_type: "voice",
      attachment_error: true,
    });
  });
});
