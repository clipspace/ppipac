import { describe, expect, it, vi } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { FacebookMessengerAdapter } from "../src/meta/facebook.js";
import { normalizeEntry } from "../src/meta/normalize.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { GraphClient } from "../src/graph/client.js";
import type { ServerClient, UploadMediaInput } from "../src/server-client.js";
import type { BridgeEventPayload, MediaRef } from "../src/types.js";
import {
  FACEBOOK_ACCOUNT_ID,
  USER_ID,
  facebookCredentials,
  testConfig,
} from "./helpers.js";

describe("Meta view-once and ephemeral separation", () => {
  it("keeps an ephemeral normal attachment out of view-once on upload and emit", async () => {
    const uploads: UploadMediaInput[] = [];
    const events: BridgeEventPayload[] = [];
    const server: ServerClient = {
      fetchMedia: async () => ({ buffer: Buffer.from([1]), contentType: "image/jpeg" }),
      uploadMedia: async (_base, _account, input): Promise<MediaRef> => {
        uploads.push(input);
        return {
          id: "media-ephemeral",
          kind: input.kind,
          mime_type: input.mimeType,
          file_name: input.fileName,
          size_bytes: input.buffer.byteLength,
          width: null,
          height: null,
          duration_ms: null,
          thumbnail_available: false,
          view_once: input.viewOnce,
          viewed_at: null,
          revealed_at: null,
          ephemeral: false,
          voice_note: false,
          waveform: null,
          transcription: null,
          transcription_status: null,
        };
      },
    };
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
    const context: AdapterSessionContext = {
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
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    try {
      const session = adapter.createSession(context);
      const entry = normalizeEntry(
        {
          id: "page-1",
          messaging: [
            {
              sender: { id: "psid-1" },
              recipient: { id: "page-1" },
              timestamp: 1_700_000_000_000,
              message: {
                mid: "mid-ephemeral",
                is_ephemeral: true,
                attachments: [
                  {
                    type: "image",
                    payload: {
                      url: "https://scontent.xx.fbcdn.net/photo.jpg",
                      mime_type: "image/jpeg",
                    },
                  },
                ],
              },
            },
          ],
        },
        "facebook",
      );
      if (entry === null) throw new Error("normalized entry missing");
      expect(entry.events[0]).toMatchObject({
        view_once: false,
        ephemeral: true,
      });
      await session.handleWebhookEntry(entry);
    } finally {
      fetchSpy.mockRestore();
    }

    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.viewOnce).toBe(false);
    const messageEvent = events.find((event) => event.type === "message");
    if (messageEvent === undefined || messageEvent.type !== "message") {
      throw new Error("missing message event");
    }
    expect(messageEvent.data.message.view_once).toBe(false);
    expect(messageEvent.data.message.media?.view_once).toBe(false);
    expect(messageEvent.data.raw_metadata).toMatchObject({ ephemeral: true });
  });

  it("keeps an explicit string view_once flag from Meta payloads", () => {
    const entry = normalizeEntry(
      {
        id: "page-1",
        messaging: [
          {
            sender: { id: "psid-1" },
            recipient: { id: "page-1" },
            timestamp: 1_700_000_000_000,
            message: {
              mid: "mid-view-once",
              view_once: "true",
              attachments: [
                {
                  type: "image",
                  payload: {
                    url: "https://scontent.xx.fbcdn.net/once.jpg",
                    mime_type: "image/jpeg",
                  },
                },
              ],
            },
          },
        ],
      },
      "facebook",
    );
    expect(entry?.events[0]).toMatchObject({
      view_once: true,
      ephemeral: false,
    });
  });
});
