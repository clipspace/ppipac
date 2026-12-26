import { describe, expect, it } from "vitest";

import { parseCredentials } from "../src/cookies.js";
import { BridgeUnavailableError } from "../src/errors.js";
import { snapchatMessageEventId, snapchatReceiptEventId } from "../src/events.js";
import {
  SnapchatWebSession,
  type SessionEmitOptions,
} from "../src/snapchat/session.js";
import type {
  BridgeEventDataMap,
  BridgeEventType,
} from "../src/types.js";
import {
  ACCOUNT_ID,
  FakeBrowserDriver,
  FakeMediaClient,
  defaultIdentity,
  defaultSnapshot,
  routePageScripts,
  sampleCredentials,
  testConfig,
  testLogger,
  USER_ID,
  waitFor,
} from "./helpers.js";

interface EmittedEvent {
  type: BridgeEventType;
  data: BridgeEventDataMap[BridgeEventType];
  options: SessionEmitOptions | undefined;
}

function makeSession(
  overrides: {
    driver?: FakeBrowserDriver;
    media?: FakeMediaClient;
    config?: ReturnType<typeof testConfig>;
    events?: EmittedEvent[];
  } = {},
) {
  const driver = overrides.driver ?? new FakeBrowserDriver();
  const media = overrides.media ?? new FakeMediaClient();
  const events = overrides.events ?? [];
  const config = overrides.config ?? testConfig();
  const session = new SnapchatWebSession({
    accountId: ACCOUNT_ID,
    internalBaseUrl: "http://127.0.0.1:9",
    credentials: parseCredentials(sampleCredentials()),
    config,
    logger: testLogger(),
    media,
    driver,
    emit: (type, data, options) => {
      events.push({
        type,
        data: data as BridgeEventDataMap[BridgeEventType],
        options,
      });
      return true;
    },
  });
  return { session, driver, media, events, config };
}

describe("SnapchatWebSession lifecycle", () => {
  it("starts, injects cookies, emits connected, and stops cleanly", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {});
    const { session, events } = makeSession({ driver });
    await session.start();
    expect(driver.launchCount).toBe(1);
    const context = driver.lastContext;
    expect(context?.addedCookies.map((c) => c.name)).toEqual([
      "__Host-sc-a-auth-session",
      "sc-a-nonce",
    ]);
    expect(context?.addedCookies[0]?.domain).toBe("accounts.snapchat.com");
    expect(driver.lastContextOptions?.userAgent).toContain("Chrome/");
    const status = session.status();
    expect(status).toMatchObject({
      account_id: ACCOUNT_ID,
      source: "snapchat",
      state: "connected",
      connected: true,
      remote_account_id: "11111111-1111-4111-8111-111111111111",
      display_name: "Snap Tester",
    });
    expect(status.capabilities.read_receipts).toBe(false);
    expect(status.capabilities.text).toBe(true);
    expect(events[0]).toMatchObject({
      type: "connection",
      data: {
        state: "connected",
        capabilities: { read_receipts: false },
      },
    });

    await session.stop();
    expect(session.status().state).toBe("disconnected");
    expect(events.at(-1)).toMatchObject({
      type: "connection",
      data: { state: "disconnected" },
    });
    expect(driver.browsers[0]?.closed).toBe(true);
    expect(driver.lastContext?.closed).toBe(true);
    expect(driver.lastPage?.closed).toBe(true);
  });

  it("fails start with login_required when the page is logged out", async () => {
    const driver = new FakeBrowserDriver();
    driver.pageUrl = "https://accounts.snapchat.com/v2/login";
    const { session, events } = makeSession({ driver });
    await expect(session.start()).rejects.toMatchObject({ code: "login_required" });
    expect(session.status()).toMatchObject({
      state: "error",
      last_error_code: "login_required",
    });
    expect(events.at(-1)).toMatchObject({ type: "connection", data: { state: "error" } });
    expect(driver.browsers[0]?.closed).toBe(true);
  });

  it("fails start with a clear bundle error when webpack/store never appears", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {
      identity: () => defaultIdentity({ ok: false, reason: "not_snapchat", authenticated: false }),
    });
    const { session } = makeSession({
      driver,
      config: testConfig({ snapchatStartTimeoutMs: 40 }),
    });
    await expect(session.start()).rejects.toThrow(/Snapchat Web app did not load \(not_snapchat\)/);
    expect(session.status().state).toBe("error");
  });

  it("recovers by relaunching the page after a crash", async () => {
    const driver = new FakeBrowserDriver();
    let snapshotCalls = 0;
    routePageScripts(driver, {
      snapshot: () => {
        snapshotCalls += 1;
        if (snapshotCalls === 2) {
          throw new Error("Target page, context or browser has been closed");
        }
        return defaultSnapshot();
      },
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    await waitFor(() => driver.launchCount === 2, 2_000);
    await waitFor(
      () =>
        events.filter(
          (event) =>
            event.type === "connection" &&
            (event.data as BridgeEventDataMap["connection"]).state === "connected",
        ).length >= 2,
      2_000,
    );
    expect(session.status().state).toBe("connected");
    await session.stop();
  });

  it("does not resurrect a session stopped while recovery is in flight", async () => {
    const driver = new FakeBrowserDriver();
    let snapshotCalls = 0;
    routePageScripts(driver, {
      snapshot: () => {
        snapshotCalls += 1;
        if (snapshotCalls === 2) {
          throw new Error("Target page, context or browser has been closed");
        }
        return defaultSnapshot();
      },
    });
    let launches = 0;
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const gatedDriver = {
      async launch() {
        launches += 1;
        if (launches === 2) await secondGate;
        return driver.launch({ headless: true });
      },
    };
    const events: EmittedEvent[] = [];
    const session = new SnapchatWebSession({
      accountId: ACCOUNT_ID,
      internalBaseUrl: "http://127.0.0.1:9",
      credentials: parseCredentials(sampleCredentials()),
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: gatedDriver,
      emit: (type, data, options) => {
        events.push({
          type,
          data: data as BridgeEventDataMap[BridgeEventType],
          options,
        });
      },
    });
    await session.start();
    await waitFor(() => launches === 2, 2_000);
    const stopping = session.stop();
    releaseSecond();
    await stopping;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(session.status().state).toBe("disconnected");
    expect(
      events.filter(
        (event) =>
          event.type === "connection" &&
          (event.data as BridgeEventDataMap["connection"]).state === "connected",
      ),
    ).toHaveLength(1);
    expect(driver.browsers.every((browser) => browser.closed)).toBe(true);
  });

  it("cancels start when stop runs before the browser finishes launching", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {});
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let launches = 0;
    const gatedDriver = {
      async launch(options?: { headless?: boolean }) {
        launches += 1;
        await gate;
        return driver.launch(options);
      },
    };
    const events: EmittedEvent[] = [];
    const session = new SnapchatWebSession({
      accountId: ACCOUNT_ID,
      internalBaseUrl: "http://127.0.0.1:9",
      credentials: parseCredentials(sampleCredentials()),
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: gatedDriver,
      emit: (type, data, options) => {
        events.push({
          type,
          data: data as BridgeEventDataMap[BridgeEventType],
          options,
        });
      },
    });
    const starting = session.start();
    await waitFor(() => launches === 1);
    const stopping = session.stop();
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await expect(starting).rejects.toMatchObject({
      code: "bridge_unavailable",
      message: expect.stringContaining("cancelled"),
    });
    await stopping;
    expect(session.status().state).toBe("disconnected");
    expect(
      events.some(
        (event) =>
          event.type === "connection" &&
          (event.data as BridgeEventDataMap["connection"]).state === "connected",
      ),
    ).toBe(false);
    expect(driver.browsers.every((browser) => browser.closed)).toBe(true);
    // No observer timer was armed by the cancelled start.
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(driver.lastPage?.scripts.filter((entry) => entry.script.includes("conversations.slice(0, 250)")).length ?? 0).toBe(0);
  });

  it("relaunches the page when a helper call times out", async () => {
    const driver = new FakeBrowserDriver();
    let snapshotCalls = 0;
    routePageScripts(driver, {
      snapshot: () => {
        snapshotCalls += 1;
        if (snapshotCalls === 2) {
          return new Promise(() => {
            // never resolves; evaluatePage must time out and recover
          });
        }
        return defaultSnapshot();
      },
    });
    const { session, events } = makeSession({
      driver,
      config: testConfig({ snapchatHelperTimeoutMs: 1_000, snapchatPollIntervalMs: 250 }),
    });
    await session.start();
    await waitFor(() => driver.launchCount === 2, 3_000);
    await waitFor(
      () =>
        events.filter(
          (event) =>
            event.type === "connection" &&
            (event.data as BridgeEventDataMap["connection"]).state === "connected",
        ).length >= 2,
      3_000,
    );
    expect(session.status().state).toBe("connected");
    await session.stop();
  });
});

describe("SnapchatWebSession inbound messages", () => {
  it("emits text messages with stable event ids and mapped fields", async () => {
    const driver = new FakeBrowserDriver();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "100",
              senderId: "friend-1",
              senderName: "Alice",
              createdAt: Date.now(),
              contentType: 2,
              text: "hello from Alice",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.options?.eventId).toBe(
      snapchatMessageEventId(ACCOUNT_ID, "conv-1", "100"),
    );
    expect(messageEvent?.data).toMatchObject({
      chat: { remote_id: "conv-1", title: "Alice", kind: "direct" },
      message: {
        remote_id: "100",
        sender_remote_id: "friend-1",
        sender_name: "Alice",
        direction: "incoming",
        kind: "text",
        text: "hello from Alice",
        media: null,
        view_once: false,
      },
      raw_metadata: { snapchat: { content_type: 2 } },
    });
    await session.stop();
  });

  it("decrypts a snap, uploads it with view_once and merges overlay metadata", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let snapshot = defaultSnapshot();
    let decryptArg: unknown = null;
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: (arg) => {
        decryptArg = arg;
        return {
          ok: true,
          mediaBase64: Buffer.from("jpeg-bytes").toString("base64"),
          mime: "image/jpeg",
          kind: "image",
          bytes: 10,
          mergedOverlay: true,
        };
      },
    });
    const { session, events } = makeSession({ driver, media });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "200",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(decryptArg).toMatchObject({
      conversationId: "conv-1",
      messageId: "200",
      maxBytes: 25 * 1024 * 1024,
    });
    expect(media.uploads).toHaveLength(1);
    expect(media.uploads[0]?.input).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
      viewOnce: true,
    });
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: {
        kind: "image",
        view_once: true,
        media: { id: "server-media-id", kind: "image" },
      },
      raw_metadata: {
        snapchat: { content_type: 1, decrypted: true, merged_overlay: true },
      },
    });
    await session.stop();
  });

  it("emits a placeholder for payload-less snaps without trying to decrypt", async () => {
    const driver = new FakeBrowserDriver();
    let decryptCalls = 0;
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => {
        decryptCalls += 1;
        return { ok: false, reason: "payload_less" };
      },
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "201",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(decryptCalls).toBe(0);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: {
        kind: "text",
        view_once: true,
        media: null,
        text: expect.stringContaining("Snap"),
      },
      raw_metadata: {
        snapchat: { content_type: 1, placeholder: true, reason: "payload_less" },
      },
    });
    await session.stop();
  });

  it("emits a placeholder when media download/decrypt fails", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => ({ ok: false, reason: "download_failed", error: "TypeError" }),
    });
    const { session, events } = makeSession({ driver, media });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "202",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 3,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(media.uploads).toHaveLength(0);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: { kind: "text", media: null, view_once: false },
      raw_metadata: {
        snapchat: { content_type: 3, placeholder: true, reason: "download_failed" },
      },
    });
    await session.stop();
  });

  it("emits a placeholder when server media upload fails", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    media.uploadError = new Error("upload failed");
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => ({
        ok: true,
        mediaBase64: Buffer.from("bytes").toString("base64"),
        mime: "image/png",
        kind: "image",
        bytes: 5,
        mergedOverlay: false,
      }),
    });
    const { session, events } = makeSession({ driver, media });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "203",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: { kind: "text", view_once: true },
      raw_metadata: {
        snapchat: { placeholder: true, reason: "media_upload_failed" },
      },
    });
    expect(media.uploadAttempts).toBe(1);
    await session.stop();
  });

  it("retries transient inbound media upload failures before giving up", async () => {
    const { BridgeUnavailableError } = await import("../src/errors.js");
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    media.uploadFailures = [
      new BridgeUnavailableError("temporary", 502),
      new BridgeUnavailableError("temporary", 502),
    ];
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => ({
        ok: true,
        mediaBase64: Buffer.from("bytes").toString("base64"),
        mime: "image/png",
        kind: "image",
        bytes: 5,
        mergedOverlay: false,
      }),
    });
    const { session, events } = makeSession({
      driver,
      media,
      config: testConfig({
        snapchatMediaUploadRetries: 2,
        snapchatMediaUploadRetryDelayMs: 1,
      }),
    });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "204",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(media.uploadAttempts).toBe(3);
    expect(media.uploads).toHaveLength(1);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: { kind: "image", view_once: true },
      raw_metadata: { snapchat: { decrypted: true } },
    });
    await session.stop();
  });

  it("rejects oversized decrypted media before decoding base64", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => ({
        ok: true,
        mediaBase64: Buffer.alloc(64).toString("base64"),
        mime: "image/png",
        kind: "image",
        bytes: 64,
        mergedOverlay: false,
      }),
    });
    const { session, events } = makeSession({
      driver,
      media,
      config: testConfig({ maxMediaBytes: 8 }),
    });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "205",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(media.uploadAttempts).toBe(0);
    expect(events.find((event) => event.type === "message")?.data).toMatchObject({
      raw_metadata: { snapchat: { placeholder: true, reason: "too_large" } },
    });
    await session.stop();
  });
});

describe("SnapchatWebSession send / read / typing", () => {
  it("sends text through sendTextMessage and emits a local sent receipt", async () => {
    const driver = new FakeBrowserDriver();
    let sendArg: Record<string, unknown> | null = null;
    routePageScripts(driver, {
      sendText: (arg) => {
        sendArg = arg as Record<string, unknown>;
        return { ok: true, messageId: "777" };
      },
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    const result = await session.send({
      remote_id: "conv-1",
      kind: "text",
      text: "hello back",
      media: null,
      reply_to: "555",
      view_once: false,
      ephemeral: false,
    });
    expect(result.remote_message_id).toBe("777");
    expect(result.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(sendArg).toMatchObject({
      conversationId: "conv-1",
      text: "hello back",
      quotedId: "555",
    });
    expect(String(sendArg?.["messageId"])).toMatch(/^\d+$/);
    const page = driver.lastPage;
    const textCall = page?.scripts.find((entry) => entry.script.includes("sendTextMessage"));
    const sendScript = textCall?.script ?? "";
    expect(sendScript).toContain("sendTextMessage");
    expect(sendScript).toContain("quotedMessageId");
    expect(sendScript).not.toContain("BigInt(messageId)");
    await waitFor(() => events.some((event) => event.type === "receipt"));
    const receipt = events.find((event) => event.type === "receipt");
    expect(receipt?.data).toMatchObject({
      chat_remote_id: "conv-1",
      message_remote_ids: ["777"],
      status: "sent",
      timestamp: result.timestamp,
    });
    expect(receipt?.options?.eventId).toBe(
      snapchatReceiptEventId(ACCOUNT_ID, "conv-1", "777", "sent"),
    );
    expect(events.some((event) => event.type === "message")).toBe(false);
    await session.stop();
  });

  it("emits self-authored messages from other devices as outgoing", async () => {
    const driver = new FakeBrowserDriver();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "700",
              senderId: "11111111-1111-4111-8111-111111111111",
              senderName: "Me",
              createdAt: Date.now(),
              contentType: 2,
              text: "sent from my phone",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.options?.eventId).toBe(
      snapchatMessageEventId(ACCOUNT_ID, "conv-1", "700"),
    );
    expect(messageEvent?.data).toMatchObject({
      chat: { remote_id: "conv-1", title: "Alice", kind: "direct" },
      message: {
        remote_id: "700",
        sender_remote_id: "11111111-1111-4111-8111-111111111111",
        sender_name: "Me",
        direction: "outgoing",
        kind: "text",
        text: "sent from my phone",
        status: "sent",
      },
      raw_metadata: {
        snapchat: { content_type: 2, from_me: true },
      },
    });
    await session.stop();
  });

  it("retries a message instead of marking it seen when the event queue rejects it", async () => {
    const driver = new FakeBrowserDriver();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, { snapshot: () => snapshot });
    let rejectMessages = true;
    const events: EmittedEvent[] = [];
    const logger = testLogger();
    const session = new SnapchatWebSession({
      accountId: ACCOUNT_ID,
      internalBaseUrl: "http://127.0.0.1:9",
      credentials: parseCredentials(sampleCredentials()),
      config: testConfig(),
      logger,
      media: new FakeMediaClient(),
      driver,
      emit: (type, data, options) => {
        if (type === "message" && rejectMessages) return false;
        events.push({
          type,
          data: data as BridgeEventDataMap[BridgeEventType],
          options,
        });
        return true;
      },
    });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "950",
              senderId: "friend-1",
              senderName: "Alice",
              createdAt: Date.now(),
              contentType: 2,
              text: "must not be lost",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() =>
      logger.entries.some(
        (entry) =>
          entry.level === "warn" &&
          entry.message === "Snapchat message handling failed",
      ),
    );
    const observer = (session as unknown as { observer: { seenCount: number } | null })
      .observer;
    expect(observer?.seenCount).toBe(0);
    expect(events.some((event) => event.type === "message")).toBe(false);

    rejectMessages = false;
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    expect(events.find((event) => event.type === "message")?.data).toMatchObject({
      message: { remote_id: "950", text: "must not be lost" },
    });
    await session.stop();
  });

  it("suppresses only local-send echoes and not other self messages", async () => {
    const driver = new FakeBrowserDriver();
    let snapshot = defaultSnapshot();
    let nextSend: unknown = { ok: true, messageId: "777", confirmed: true };
    routePageScripts(driver, {
      snapshot: () => snapshot,
      sendText: () => nextSend,
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    // Confirmed local send remote id: the matching store echo is suppressed.
    await session.send({
      remote_id: "conv-1",
      kind: "text",
      text: "local one",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "777",
              senderId: "11111111-1111-4111-8111-111111111111",
              senderName: "Me",
              createdAt: Date.now(),
              contentType: 2,
              text: "local one",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(events.some((event) => event.type === "message")).toBe(false);

    // Unconfirmed fallback id: no receipt is scheduled and the send returns a
    // local sent marker; the one-shot fingerprint still suppresses the later
    // store echo even when Snapchat assigns a different local id.
    nextSend = { ok: true, messageId: "999", confirmed: false };
    const fallbackResult = await session.send({
      remote_id: "conv-1",
      kind: "text",
      text: "fallback local",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    expect(fallbackResult.remote_message_id).toBe("");
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "777",
              senderId: "11111111-1111-4111-8111-111111111111",
              senderName: "Me",
              createdAt: Date.now(),
              contentType: 2,
              text: "local one",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
            {
              id: "1000",
              senderId: "11111111-1111-4111-8111-111111111111",
              senderName: "Me",
              createdAt: Date.now(),
              contentType: 2,
              text: "fallback local",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(events.some((event) => event.type === "message")).toBe(false);

    // A genuinely different self message (another device) is emitted.
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "1001",
              senderId: "11111111-1111-4111-8111-111111111111",
              senderName: "Me",
              createdAt: Date.now(),
              contentType: 2,
              text: "from the phone",
              hasMedia: false,
              remoteMediaCount: 0,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => events.some((event) => event.type === "message"), 2_000);
    const messageEvent = events.find((event) => event.type === "message");
    expect(messageEvent?.data).toMatchObject({
      message: {
        remote_id: "1001",
        direction: "outgoing",
        text: "from the phone",
        status: "sent",
      },
    });
    await session.stop();
  });

  it("deduplicates retries by client_id and returns the same result without re-sending", async () => {
    const driver = new FakeBrowserDriver();
    let sends = 0;
    routePageScripts(driver, {
      sendText: () => {
        sends += 1;
        return { ok: true, messageId: `idem-${sends}` };
      },
    });
    const { session, events } = makeSession({ driver });
    await session.start();
    const request = {
      remote_id: "conv-1",
      kind: "text" as const,
      text: "once",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
      client_id: "client-1",
    };
    const first = await session.send(request);
    const second = await session.send(request);
    expect(first).toEqual(second);
    expect(first.remote_message_id).toBe("idem-1");
    expect(sends).toBe(1);
    const third = await session.send({ ...request, client_id: "client-2" });
    expect(third.remote_message_id).toBe("idem-2");
    expect(sends).toBe(2);
    await waitFor(
      () => events.filter((event) => event.type === "receipt").length >= 1,
    );
    expect(
      events.filter(
        (event) =>
          event.type === "receipt" &&
          (event.data as { message_remote_ids: string[] }).message_remote_ids[0] === "idem-1",
      ),
    ).toHaveLength(1);
    await session.stop();
  });

  it("maps helper/send failures to clear structured errors", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {
      sendText: () => ({ ok: false, reason: "send_text_unavailable" }),
    });
    const { session } = makeSession({ driver });
    await session.start();
    await expect(
      session.send({
        remote_id: "conv-1",
        kind: "text",
        text: "hi",
        media: null,
        reply_to: null,
        view_once: false,
        ephemeral: false,
      }),
    ).rejects.toMatchObject({
      code: "bridge_unavailable",
      message: expect.stringContaining("Snapchat bundle may have changed"),
    });
    await session.stop();

    const driver2 = new FakeBrowserDriver();
    routePageScripts(driver2, {
      sendText: () => ({ ok: false, reason: "conversation_not_found" }),
    });
    const second = makeSession({ driver: driver2 });
    await second.session.start();
    await expect(
      second.session.send({
        remote_id: "missing-conv",
        kind: "text",
        text: "hi",
        media: null,
        reply_to: null,
        view_once: false,
        ephemeral: false,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await second.session.stop();
  });

  it("sends image attachments through sendMediaMessage and rejects unsupported kinds", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let mediaArg: Record<string, unknown> | null = null;
    routePageScripts(driver, {
      sendMedia: (arg) => {
        mediaArg = arg as Record<string, unknown>;
        return { ok: true, messageId: "media-9" };
      },
    });
    const { session, events } = makeSession({ driver, media });
    await session.start();
    const result = await session.send({
      remote_id: "conv-1",
      kind: "image",
      text: null,
      media: {
        id: "attachment-1",
        kind: "image",
        mime_type: "image/png",
        file_name: "photo.png",
        view_once: false,
      },
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    expect(result.remote_message_id).toBe("media-9");
    expect(mediaArg).toMatchObject({
      conversationId: "conv-1",
      fileName: "photo.png",
      mimeType: "image/png",
      mediaBase64: Buffer.from("image-bytes").toString("base64"),
    });
    await waitFor(() =>
      events.some(
        (event) =>
          event.type === "receipt" &&
          (event.data as { message_remote_ids: string[] }).message_remote_ids.includes("media-9"),
      ),
    );
    await expect(
      session.send({
        remote_id: "conv-1",
        kind: "audio",
        text: null,
        media: {
          id: "attachment-2",
          kind: "audio",
          mime_type: "audio/ogg",
          file_name: "voice.ogg",
          view_once: false,
        },
        reply_to: null,
        view_once: false,
        ephemeral: false,
      }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(
      session.send({
        remote_id: "conv-1",
        kind: "image",
        text: null,
        media: {
          id: "attachment-3",
          kind: "image",
          mime_type: "image/png",
          file_name: "photo.png",
          view_once: false,
        },
        reply_to: null,
        view_once: true,
        ephemeral: false,
      }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(
      session.send({
        remote_id: "conv-1",
        kind: "poll",
        text: null,
        media: null,
        reply_to: null,
        view_once: false,
        ephemeral: false,
      }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    await session.stop();
  });

  it("preserves reply_to on media captions and passes the configured correlation wait", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let mediaArg: Record<string, unknown> | null = null;
    let textArg: Record<string, unknown> | null = null;
    routePageScripts(driver, {
      sendMedia: (arg) => {
        mediaArg = arg as Record<string, unknown>;
        return { ok: true, messageId: "8001", confirmed: true };
      },
      sendText: (arg) => {
        textArg = arg as Record<string, unknown>;
        return { ok: true, messageId: "8002", confirmed: true };
      },
    });
    const { session, events } = makeSession({ driver, media });
    await session.start();
    const result = await session.send({
      remote_id: "conv-1",
      kind: "image",
      text: "caption reply",
      media: {
        id: "attachment-1",
        kind: "image",
        mime_type: "image/png",
        file_name: "photo.png",
        view_once: false,
      },
      reply_to: "555",
      view_once: false,
      ephemeral: false,
    });
    expect(result.remote_message_id).toBe("8001");
    expect(String(mediaArg?.["clientToken"])).toMatch(/^\d+$/);
    expect(mediaArg?.["resultWaitMs"]).toBe(50);
    expect(textArg).toMatchObject({
      conversationId: "conv-1",
      text: "caption reply",
      quotedId: "555",
    });
    expect(textArg?.["resultWaitMs"]).toBe(50);
    await waitFor(
      () =>
        events.filter(
          (event) =>
            event.type === "receipt" &&
            (event.data as { message_remote_ids: string[] }).message_remote_ids.some(
              (id) => id === "8001" || id === "8002",
            ),
        ).length >= 2,
    );
    await session.stop();
  });

  it("flushes a pending sent receipt on stop instead of leaving it pending", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {
      sendText: () => ({ ok: true, messageId: "7001", confirmed: true }),
    });
    const { session, events } = makeSession({
      driver,
      config: testConfig({ snapchatSentReceiptDelayMs: 5_000 }),
    });
    await session.start();
    await session.send({
      remote_id: "conv-1",
      kind: "text",
      text: "flush receipt",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    expect(events.some((event) => event.type === "receipt")).toBe(false);
    await session.stop();
    const receipts = events.filter((event) => event.type === "receipt");
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.data).toMatchObject({
      chat_remote_id: "conv-1",
      message_remote_ids: ["7001"],
      status: "sent",
    });
  });

  it("treats read and typing as strict no-ops that never touch the page", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {});
    const { session } = makeSession({ driver });
    await session.start();
    const page = driver.lastPage;
    const before = page?.scripts.length ?? 0;
    await session.read({
      remote_id: "conv-1",
      message_remote_ids: ["100", "101"],
    });
    await session.typing({ remote_id: "conv-1", is_typing: true });
    expect(page?.scripts.length).toBe(before);
    await session.stop();
    // Also safe when inactive.
    await session.read({ remote_id: "conv-1" });
    await session.typing({ remote_id: "conv-1", is_typing: false });
  });

  it("never executes receipt, view, screenshot, replay or seen-state page operations", async () => {
    const driver = new FakeBrowserDriver();
    const media = new FakeMediaClient();
    let snapshot = defaultSnapshot();
    routePageScripts(driver, {
      snapshot: () => snapshot,
      decrypt: () => ({
        ok: true,
        mediaBase64: Buffer.from("bytes").toString("base64"),
        mime: "image/png",
        kind: "image",
        bytes: 5,
        mergedOverlay: false,
      }),
    });
    const { session } = makeSession({ driver, media });
    await session.start();
    snapshot = defaultSnapshot({
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [
            { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
            { id: "friend-1", name: "Alice", username: "alice" },
          ],
          messages: [
            {
              id: "300",
              senderId: "friend-1",
              createdAt: Date.now(),
              contentType: 1,
              text: "",
              hasMedia: true,
              remoteMediaCount: 1,
              quotedId: "",
              quotedSenderId: "",
            },
          ],
          lastAt: Date.now(),
        },
      ],
    });
    await waitFor(() => session.status().connected && media.uploads.length === 1, 2_000);
    await session.send({
      remote_id: "conv-1",
      kind: "text",
      text: "no receipt",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    await session.send({
      remote_id: "conv-1",
      kind: "image",
      text: null,
      media: {
        id: "attachment-1",
        kind: "image",
        mime_type: "image/png",
        file_name: "photo.png",
        view_once: false,
      },
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    await session.read({ remote_id: "conv-1", message_remote_ids: ["300"] });
    await session.typing({ remote_id: "conv-1", is_typing: true });

    const forbidden = [
      "displayedMessages",
      "mark_viewed",
      "markViewed",
      "readreceipt",
      "viewhistory",
      "openedBy",
      "seenBy",
      "SCREENSHOT",
      "SCREEN_RECORD",
      "REPLAY",
      "UpdateContentMessage",
      "updateMessage",
      "sendSnap",
      "screenshotted",
      "screenRecorded",
      "replayedBy",
    ];
    const page = driver.lastPage;
    expect(page?.scripts.length).toBeGreaterThan(0);
    for (const entry of page?.scripts ?? []) {
      for (const token of forbidden) {
        expect(entry.script).not.toContain(token);
      }
    }
    await session.stop();
  });
});

describe("SnapchatWebSession directory and direct chats", () => {
  it("searches contacts from loaded conversations and resolves existing direct chats", async () => {
    const driver = new FakeBrowserDriver();
    routePageScripts(driver, {
      snapshot: () =>
        defaultSnapshot({
          conversations: [
            {
              id: "conv-1",
              title: "Alice",
              kind: "direct",
              participants: [
                { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
                { id: "friend-1", name: "Alice", username: "alice" },
              ],
              messages: [],
              lastAt: 1,
            },
          ],
        }),
    });
    const { session } = makeSession({ driver });
    await session.start();
    const contacts = await session.searchDirectory({ q: "alice", limit: 10 });
    expect(contacts).toEqual([
      {
        remote_id: "conv-1",
        user_id: "friend-1",
        title: "Alice",
        username: "alice",
        existing_chat: true,
      },
    ]);
    const direct = await session.resolveDirectChat({ username: "alice" });
    expect(direct).toEqual({
      chat: { remote_id: "conv-1", title: "Alice", username: "alice" },
      created: false,
    });
    await expect(
      session.resolveDirectChat({ username: "nobody" }),
    ).rejects.toMatchObject({ code: "not_found" });
    await session.stop();
  });
});
