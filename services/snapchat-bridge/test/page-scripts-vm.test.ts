import vm from "node:vm";

import { describe, expect, it } from "vitest";

import {
  decryptMediaScript,
  identityScript,
  sendMediaScript,
  sendTextScript,
  snapshotScript,
} from "../src/snapchat/page-scripts.js";

function protoTextField2Text(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const inner = new Uint8Array(2 + bytes.length);
  inner[0] = 0x0a; // field 1, wire 2
  inner[1] = bytes.length;
  inner.set(bytes, 2);
  const outer = new Uint8Array(2 + inner.length);
  outer[0] = 0x12; // field 2, wire 2
  outer[1] = inner.length;
  outer.set(inner, 2);
  return outer;
}

interface VmOptions {
  missingHelper?: boolean;
  downloadBytes?: Uint8Array;
  sendResult?: unknown;
}

function createVmPage(options: VmOptions = {}) {
  const sendCalls: Array<{ target: unknown; text: string; opts: unknown }> = [];
  const mediaCalls: Array<{ destination: unknown; files: unknown[] }> = [];
  const helperCalls: Array<{ helper: string; context?: string }> = [];

  class FakeFile {
    readonly type: string;
    constructor(
      readonly parts: unknown[],
      readonly name: string,
      options?: { type?: string },
    ) {
      this.type = options?.type ?? "";
    }
  }
  class FakeBlob {
    constructor(readonly parts: unknown[], readonly options?: unknown) {}
  }

  const conv = {
    conversation: {
      conversationId: { str: "conv-1", id: new Uint8Array([1]) },
      participants: [{ str: "self-1" }, { str: "friend-1" }],
    },
    messages: new Map<string, unknown>([
      [
        "100",
        {
          descriptor: { messageId: 100n },
          senderId: { str: "friend-1" },
          metadata: { createdAt: 1_700_000_000_000n },
          messageContent: {
            contentType: 2,
            content: protoTextField2Text("hello from proto"),
            remoteMediaReferences: [],
          },
        },
      ],
      [
        "200",
        {
          descriptor: { messageId: 200n },
          senderId: { str: "friend-1" },
          metadata: { createdAt: 1_700_000_001_000n },
          messageContent: {
            contentType: 1,
            content: new Uint8Array(0),
            remoteMediaReferences: [
              { mediaReferences: [{ contentObject: new Uint8Array([9, 9]) }] },
            ],
          },
        },
      ],
    ]),
  };

  const state = {
    auth: {
      userId: "self-1",
      me: { displayName: "Self User", username: "selfuser" },
    },
    user: {
      publicUsers: new Map<unknown, unknown>([
        [
          { str: "friend-1" },
          { display_name: "Alice", username: "alice" },
        ],
      ]),
    },
    messaging: {
      feed: {
        "conv-1": {
          conversationId: { str: "conv-1", id: new Uint8Array([1]) },
          conversationTitle: "Alice",
          participants: [{ str: "self-1" }, { str: "friend-1" }],
          displayInfo: { displayTimestamp: "1700000001000" },
        },
      },
      conversations: new Map([["conv-1", conv]]),
      sendTextMessage: async (target: unknown, text: string, opts: unknown) => {
        sendCalls.push({ target, text, opts });
        return options.sendResult;
      },
      sendMediaMessage: async (destination: unknown, files: unknown[]) => {
        mediaCalls.push({ destination, files });
      },
    },
  };

  const store = {
    getState: () => state,
    setState: () => {},
    subscribe: () => () => {},
  };

  const layers = [
    {
      mediaMetadata: {
        type: "Image",
        encryptionInfo: { key: new Uint8Array([1]), iv: new Uint8Array([2]) },
      },
      mediaReference: { contentObject: new Uint8Array([3]) },
    },
  ];

  const modules: Record<string, unknown> = {
    "m-store": function storeModule() {
      const marker = "broadcastTypingActivity";
      return marker;
    },
    "m-snapdoc": function snapdocModule() {
      const a = "chat_snap_play_once_missing_duration";
      const b = "ViewableOnWeb";
      return a + b;
    },
    "m-media": function mediaModule() {
      const a = "Please ensure video uses H264 encoding";
      const b = "get_audio_info_attempt";
      return a + b;
    },
    "m-layers": function layersModule() {
      return "snapdoc_media_missing_list_id";
    },
    "m-crypto": function cryptoModule() {
      const a = "crypto.subtle.importKey";
      const b = "AES-CBC";
      return a + b;
    },
    "m-download": function downloadModule() {
      const a = "media_download_total_latency";
      const b = "forceRefresh=True";
      return a + b;
    },
  };

  const fakeRequire = (id: string): unknown => {
    switch (id) {
      case "m-store":
        return { M: store };
      case "m-snapdoc":
        return {
          _Q: () => ({ mediaReferences: [] }),
          pU: (reference: unknown) => reference,
        };
      case "m-media":
        return {
          pU: (reference: unknown) => reference,
          qe: async (input: unknown) => ({ mediaArrayBuffer: input }),
        };
      case "m-layers":
        return options.missingHelper ? { z: "not-a-function" } : { z: () => layers };
      case "m-crypto":
        return { Am: async () => ({}) };
      case "m-download":
        return {
          V: async (_content: unknown, context: string) => {
            helperCalls.push({ helper: "downloadAndDecrypt", context });
            const bytes = options.downloadBytes ?? new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          },
        };
      default:
        throw new Error(`unknown module ${id}`);
    }
  };

  const chunks: unknown[] = [];
  const originalPush = Array.prototype.push.bind(chunks);
  (chunks as unknown as { push: (...items: unknown[]) => number }).push = (
    ...items: unknown[]
  ): number => {
    for (const item of items) {
      if (Array.isArray(item) && typeof item[2] === "function") {
        (item[2] as (req: unknown) => void)(fakeRequire);
      }
    }
    return originalPush(...items);
  };
  // One real chunk holding the fake modules; the synthetic chunks pushed by
  // the page scripts are just for capturing webpack's require function.
  originalPush([["real-chunk"], modules, () => {}]);

  const sandbox: Record<string, unknown> = {
    webpackChunk_snapchat_web_calling_app: chunks,
    crypto: { randomUUID: () => "vm-test-uuid" },
    TextDecoder,
    TextEncoder,
    atob,
    btoa,
    File: FakeFile,
    Blob: FakeBlob,
    setTimeout,
    clearTimeout,
  };
  const context = vm.createContext(sandbox);
  vm.runInContext("globalThis.window = globalThis;", context);

  const run = async (script: string, arg?: unknown): Promise<unknown> => {
    const fn = vm.runInContext(`(async (arg) => {\n${script}\n})`, context) as (
      arg: unknown,
    ) => Promise<unknown>;
    return fn(arg);
  };

  return { run, sendCalls, mediaCalls, helperCalls, state, conv };
}

describe("page-context scripts execute in a JS VM", () => {
  it("discovers the store and helpers by source strings and probes identity", async () => {
    const env = createVmPage();
    const identity = (await env.run(identityScript())) as Record<string, unknown>;
    expect(identity).toMatchObject({
      ok: true,
      authenticated: true,
      userId: "self-1",
      displayName: "Self User",
      username: "selfuser",
      helperStatus: { ok: true, missing: [] },
    });
    // Second call uses the cached discovery and stays stable.
    const again = (await env.run(identityScript())) as Record<string, unknown>;
    expect(again.helperStatus).toEqual({ ok: true, missing: [] });
  });

  it("reports missing helpers with a clear status when a module changes", async () => {
    const env = createVmPage({ missingHelper: true });
    const identity = (await env.run(identityScript())) as {
      helperStatus: { ok: boolean; missing: string[] };
    };
    expect(identity.helperStatus).toEqual({
      ok: false,
      missing: ["getMediaLayers"],
    });
  });

  it("snapshots conversations and decodes protobuf text messages", async () => {
    const env = createVmPage();
    const snapshot = (await env.run(snapshotScript(200))) as {
      ok: boolean;
      userId: string;
      conversations: Array<{
        id: string;
        title: string;
        kind: string;
        participants: Array<{ id: string; name: string; username: string }>;
        messages: Array<{
          id: string;
          senderName: string;
          contentType: number;
          text: string;
          hasMedia: boolean;
        }>;
      }>;
    };
    expect(snapshot.ok).toBe(true);
    expect(snapshot.userId).toBe("self-1");
    expect(snapshot.conversations).toHaveLength(1);
    const conversation = snapshot.conversations[0];
    expect(conversation).toMatchObject({
      id: "conv-1",
      title: "Alice",
      kind: "direct",
    });
    expect(conversation?.participants).toContainEqual({
      id: "friend-1",
      name: "Alice",
      username: "alice",
    });
    expect(conversation?.messages).toHaveLength(2);
    expect(conversation?.messages[0]).toMatchObject({
      id: "100",
      senderName: "Alice",
      contentType: 2,
      text: "hello from proto",
      hasMedia: false,
    });
    expect(conversation?.messages[1]).toMatchObject({
      id: "200",
      contentType: 1,
      hasMedia: true,
    });
  });

  it("sends text through sendTextMessage without misusing the quoted id as the new id", async () => {
    const env = createVmPage({ sendResult: { descriptor: { messageId: 999n } } });
    const result = (await env.run(sendTextScript(), {
      conversationId: "conv-1",
      text: "hello",
      messageId: "123456",
      quotedId: "",
    })) as { ok: boolean; messageId: string };
    expect(result).toEqual({ ok: true, messageId: "999", confirmed: true });
    expect(env.sendCalls).toHaveLength(1);
    const call = env.sendCalls[0];
    expect(call?.text).toBe("hello");
    expect(call?.target).toMatchObject({ str: "conv-1" });
    expect(call?.opts).toBeUndefined();
  });

  it("passes a quoted id only as the quote field and correlates the new message id", async () => {
    const env = createVmPage({ sendResult: undefined });
    const conv = env.state.messaging.conversations.get("conv-1") as {
      messages: Map<string, unknown>;
    };
    env.state.messaging.sendTextMessage = async (
      target: unknown,
      text: string,
      opts: unknown,
    ) => {
      env.sendCalls.push({ target, text, opts });
      conv.messages.set("666", {
        descriptor: { messageId: 666n },
        senderId: { str: "self-1" },
        metadata: { createdAt: BigInt(Date.now()) },
        messageContent: {
          contentType: 2,
          content: protoTextField2Text(text),
          remoteMediaReferences: [],
        },
      });
      return undefined;
    };
    const reply = (await env.run(sendTextScript(), {
      conversationId: "conv-1",
      text: "reply",
      messageId: "123456",
      quotedId: "555",
      resultWaitMs: 100,
    })) as { ok: boolean; messageId: string };
    expect(reply).toEqual({ ok: true, messageId: "666", confirmed: true });
    const opts = env.sendCalls[0]?.opts as { messageId: unknown };
    expect(typeof opts.messageId).toBe("bigint");
    expect(String(opts.messageId)).toBe("555");

    // Non-numeric quote ids are rejected instead of hanging the native queue.
    const invalid = (await env.run(sendTextScript(), {
      conversationId: "conv-1",
      text: "reply",
      messageId: "123456",
      quotedId: "not-a-number",
      resultWaitMs: 10,
    })) as { ok: boolean; reason: string };
    expect(invalid).toEqual({ ok: false, reason: "invalid_quote" });

    // No store correlation: fall back to the unique candidate id.
    const fallback = (await env.run(sendTextScript(), {
      conversationId: "conv-1",
      text: "new text",
      messageId: "123456",
      quotedId: "",
      resultWaitMs: 10,
    })) as { ok: boolean; messageId: string; confirmed: boolean };
    expect(fallback).toEqual({
      ok: true,
      messageId: "123456",
      confirmed: false,
    });

    const missing = (await env.run(sendTextScript(), {
      conversationId: "missing-conv",
      text: "hi",
      messageId: "123456",
      quotedId: "",
    })) as { ok: boolean; reason: string };
    expect(missing).toEqual({ ok: false, reason: "conversation_not_found" });
  });

  it("decrypts snap media via discovered helpers without opening the player", async () => {
    const env = createVmPage();
    const result = (await env.run(decryptMediaScript(), {
      conversationId: "conv-1",
      messageId: "200",
      maxBytes: 1024,
    })) as {
      ok: boolean;
      mediaBase64: string;
      mime: string;
      kind: string;
      mergedOverlay: boolean;
      bytes: number;
    };
    expect(result.ok).toBe(true);
    expect(result.mime).toBe("image/jpeg");
    expect(result.kind).toBe("image");
    expect(result.mergedOverlay).toBe(false);
    expect(result.bytes).toBe(4);
    expect(Buffer.from(result.mediaBase64, "base64").toString("hex")).toBe("ffd8ffe0");
    expect(env.helperCalls).toContainEqual({
      helper: "downloadAndDecrypt",
      context: "chat_snap",
    });
  });

  it("handles payload-less snaps and missing helpers without throwing", async () => {
    const env = createVmPage();
    const payloadLess = (await env.run(decryptMediaScript(), {
      conversationId: "conv-1",
      messageId: "100",
      maxBytes: 1024,
    })) as { ok: boolean; reason: string };
    expect(payloadLess).toEqual({ ok: false, reason: "payload_less" });

    const missingHelper = createVmPage({ missingHelper: true });
    const result = (await missingHelper.run(decryptMediaScript(), {
      conversationId: "conv-1",
      messageId: "200",
      maxBytes: 1024,
    })) as { ok: boolean; reason: string; missing: string[] };
    expect(result).toMatchObject({
      ok: false,
      reason: "helpers_missing",
      missing: ["getMediaLayers"],
    });
  });

  it("sends chat media via sendMediaMessage and correlates only a new media message", async () => {
    const env = createVmPage();
    const conv = env.state.messaging.conversations.get("conv-1") as {
      messages: Map<string, unknown>;
    };
    // A pre-existing self media message must never be returned as the new id.
    conv.messages.set("media-old", {
      descriptor: { messageId: 777n },
      senderId: { str: "self-1" },
      metadata: { createdAt: BigInt(Date.now()) },
      messageContent: {
        contentType: 3,
        content: new Uint8Array(0),
        remoteMediaReferences: [{ mediaReferences: [{}] }],
      },
    });
    env.state.messaging.sendMediaMessage = async (
      destination: unknown,
      files: unknown[],
    ) => {
      env.mediaCalls.push({ destination, files });
      conv.messages.set("media-new", {
        descriptor: { messageId: 888n },
        senderId: { str: "self-1" },
        metadata: { createdAt: BigInt(Date.now()) },
        messageContent: {
          contentType: 3,
          content: new Uint8Array(0),
          remoteMediaReferences: [{ mediaReferences: [{}] }],
        },
      });
    };
    const result = (await env.run(sendMediaScript(), {
      conversationId: "conv-1",
      fileName: "photo.png",
      mimeType: "image/png",
      mediaBase64: Buffer.from("png-bytes").toString("base64"),
      clientToken: "snapchat-media-test",
      resultWaitMs: 100,
    })) as { ok: boolean; messageId: string };
    expect(result).toEqual({ ok: true, messageId: "888", confirmed: true });
    expect(env.mediaCalls).toHaveLength(1);
    const call = env.mediaCalls[0];
    expect(call?.destination).toMatchObject({
      conversations: [{ str: "conv-1" }],
    });
    expect(call?.files).toHaveLength(1);
    expect((call?.files[0] as { name: string; type: string }).name).toBe("photo.png");
    expect((call?.files[0] as { type: string }).type).toBe("image/png");

    // Without a new store message the unique client token is returned.
    env.state.messaging.sendMediaMessage = async () => {};
    const fallback = (await env.run(sendMediaScript(), {
      conversationId: "conv-1",
      fileName: "photo.png",
      mimeType: "image/png",
      mediaBase64: Buffer.from("png-bytes").toString("base64"),
      clientToken: "snapchat-media-fallback",
      resultWaitMs: 10,
    })) as { ok: boolean; messageId: string };
    expect(fallback).toEqual({
      ok: true,
      messageId: "snapchat-media-fallback",
      confirmed: false,
    });
  });

  it("returns too_large before base64 encoding when decrypted media exceeds the cap", async () => {
    const env = createVmPage();
    const result = (await env.run(decryptMediaScript(), {
      conversationId: "conv-1",
      messageId: "200",
      maxBytes: 2,
    })) as { ok: boolean; reason: string };
    expect(result).toEqual({ ok: false, reason: "too_large" });
  });
});
