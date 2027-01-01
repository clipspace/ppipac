import { describe, expect, it, vi } from "vitest";

import type { MediaRef } from "@ppipac/contracts";

import type { OutboxMedia, OutboxEntry } from "./outbox";
import {
  createOutboxRunner,
  type OutboxResultEvent,
  type OutboxRunnerDeps,
  type OutboxTimerHandle,
} from "./outbox-runner";
import { createOutboxStore, type OutboxFs, type OutboxKv } from "./outbox-store";
import type { BetaMessage, BetaMessageCreate } from "./types";

function memoryKv(): OutboxKv {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
    async getAllKeys() {
      return [...data.keys()];
    },
  };
}

function memoryFs(seed: Record<string, string> = {}): OutboxFs & { files: Map<string, string> } {
  const files = new Map<string, string>(Object.entries(seed));
  const dirs = new Set<string>();
  return {
    files,
    async ensureDir(path) {
      dirs.add(path);
    },
    async copy(from, to) {
      const content = files.get(from);
      if (content === undefined) throw new Error("missing");
      files.set(to, content);
    },
    async exists(uri) {
      return files.has(uri) || dirs.has(uri);
    },
    async remove(uri) {
      for (const key of [...files.keys()]) {
        if (key === uri || key.startsWith(uri)) files.delete(key);
      }
    },
    async size(uri) {
      return files.get(uri)?.length ?? null;
    },
  };
}

const OUTBOX_DIR = "file:///doc/outbox/";

interface Harness {
  store: ReturnType<typeof createOutboxStore>;
  kv: OutboxKv;
  fs: ReturnType<typeof memoryFs>;
  runner: ReturnType<typeof createOutboxRunner>;
  results: OutboxResultEvent[];
  uploads: Array<{ media: OutboxMedia; entry: OutboxEntry }>;
  sends: Array<{ chatId: string; body: BetaMessageCreate; entry: OutboxEntry }>;
  setNow(value: number): void;
  now(): number;
  setUnlocked(value: boolean): void;
  setUser(value: string | null): void;
  timerDelay(): number | null;
  runTimer(): void;
  advance(ms: number): void;
  deps: Partial<OutboxRunnerDeps>;
  api: {
    uploadMedia: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
  };
}

function savedMessage(
  body: BetaMessageCreate,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id: `server-${body.client_id ?? "x"}`,
    chat_id: "chat-1",
    sender_id: "u1",
    direction: "outgoing",
    kind: body.media_ids?.length ? "image" : "text",
    text: body.text ?? null,
    media: null,
    timestamp: "2026-12-27T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: body.reply_to ?? null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    client_id: body.client_id,
    ...overrides,
  } as BetaMessage;
}

function mediaRef(id: string): MediaRef {
  return {
    id,
    kind: "image",
    mime_type: "image/jpeg",
    file_name: "photo.jpg",
    size_bytes: 100,
    view_once: false,
    voice_note: false,
    width: 10,
    height: 10,
    duration_ms: null,
    created_at: "2026-12-27T10:00:00.000Z",
  } as unknown as MediaRef;
}

function setup(
  overrides: Partial<OutboxRunnerDeps> & {
    seedFiles?: Record<string, string>;
  } = {},
): Harness {
  let now = 1_000_000;
  let unlocked = true;
  let user: string | null = "u1";
  let timerCallback: (() => void) | null = null;
  let timerDelay: number | null = null;
  const kv = memoryKv();
  const fs = memoryFs(
    overrides.seedFiles ?? {
      "cache://photo.jpg": "x".repeat(100),
    },
  );
  const store = createOutboxStore({
    kv,
    fs,
    outboxDir: OUTBOX_DIR,
    now: () => now,
    logError: () => {},
  });
  const results: OutboxResultEvent[] = [];
  const uploads: Harness["uploads"] = [];
  const sends: Harness["sends"] = [];
  const uploadMedia = vi.fn(async (media: OutboxMedia, entry: OutboxEntry) => {
    uploads.push({ media, entry });
    return mediaRef(`media-${uploads.length}`);
  });
  const sendMessage = vi.fn(
    async (chatId: string, body: BetaMessageCreate, entry: OutboxEntry) => {
      sends.push({ chatId, body, entry });
      return savedMessage(body);
    },
  );
  const api = { uploadMedia, sendMessage };
  const schedule = (callback: () => void, delayMs: number): OutboxTimerHandle => {
    timerCallback = callback;
    timerDelay = delayMs;
    return {
      cancel() {
        if (timerCallback === callback) {
          timerCallback = null;
          timerDelay = null;
        }
      },
    };
  };
  const runner = createOutboxRunner({
    store,
    getUser: () => user,
    isUnlocked: () => unlocked,
    uploadMedia: (media, entry) => api.uploadMedia(media, entry),
    sendMessage: (chatId, body, entry) => api.sendMessage(chatId, body, entry),
    onResult: (event) => results.push(event),
    now: () => now,
    schedule,
    ...overrides,
  });
  return {
    store,
    kv,
    fs,
    runner,
    results,
    uploads,
    sends,
    api,
    deps: overrides,
    setNow(value) {
      now = value;
    },
    now: () => now,
    setUnlocked(value) {
      unlocked = value;
    },
    setUser(value) {
      user = value;
    },
    timerDelay: () => timerDelay,
    runTimer() {
      const cb = timerCallback;
      timerCallback = null;
      timerDelay = null;
      cb?.();
    },
    advance(ms) {
      now += ms;
    },
  };
}

async function addText(
  h: Harness,
  overrides: Partial<{
    id: string;
    client_id: string;
    chat_id: string;
    text: string;
    created_at: number;
  }> = {},
) {
  const id = overrides.id ?? "e1";
  const clientId = overrides.client_id ?? `cid-${id}`;
  const result = await h.store.enqueueEntry("u1", {
    id,
    client_id: clientId,
    chat_id: overrides.chat_id ?? "chat-1",
    body: { client_id: clientId, text: overrides.text ?? "hello" },
    created_at: overrides.created_at ?? 100,
  });
  return result.entry!;
}

async function addPhoto(
  h: Harness,
  overrides: Partial<{ id: string; client_id: string; chat_id: string; text: string }> = {},
) {
  const id = overrides.id ?? "photo-1";
  const clientId = overrides.client_id ?? `cid-${id}`;
  const result = await h.store.enqueueEntry(
    "u1",
    {
      id,
      client_id: clientId,
      chat_id: overrides.chat_id ?? "chat-1",
      body: {
        client_id: clientId,
        ...(overrides.text ? { text: overrides.text } : {}),
        reply_to: "m0",
      },
    },
    [
      {
        asset: {
          uri: "cache://photo.jpg",
          name: "photo.jpg",
          type: "image/jpeg",
          size: 100,
        },
        kind: "image",
        file_name: "photo.jpg",
        mime: "image/jpeg",
        size_bytes: 100,
        width: 10,
        height: 10,
      },
    ],
  );
  return result.entry!;
}

describe("outbox runner", () => {
  it("uploads media once, sends with stored client_id, removes the entry", async () => {
    const h = setup();
    await h.runner.start("u1");
    const entry = await addPhoto(h, { text: "caption" });
    expect(entry.media).toHaveLength(1);
    expect(entry.media[0]?.local_uri).toBe(`${OUTBOX_DIR}${entry.id}/photo.jpg`);
    await h.runner.flush();
    expect(h.uploads).toHaveLength(1);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.body.client_id).toBe("cid-photo-1");
    expect(h.sends[0]?.body.media_ids).toEqual(["media-1"]);
    expect(h.sends[0]?.body.text).toBe("caption");
    expect(h.sends[0]?.body.reply_to).toBe("m0");
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.fs.files.has(`${OUTBOX_DIR}${entry.id}/photo.jpg`)).toBe(false);
    const sent = h.results.find((event) => event.kind === "sent");
    expect(sent?.kind).toBe("sent");
  });

  it("retries network failures with backoff and auto-sends when online returns", async () => {
    const h = setup();
    const networkError = { status: 0, code: "network_error" };
    h.api.sendMessage.mockRejectedValueOnce(networkError);
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    const [entry] = h.store.getEntries("u1");
    expect(entry).toMatchObject({
      status: "queued",
      attempts: 1,
      next_attempt_at: h.now() + 2_000,
    });
    expect(h.timerDelay()).toBe(2_000);
    expect(h.results.some((event) => event.kind === "retrying")).toBe(true);
    // Still backed off: an immediate tick does not spam the network.
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    // Backoff timer fires after 2s: network is back, message leaves.
    h.advance(2_000);
    h.api.sendMessage.mockImplementation(async (_chatId, body, entry) => {
      h.sends.push({ chatId: "chat-1", body, entry });
      return savedMessage(body);
    });
    h.runTimer();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
    expect(h.timerDelay()).toBeNull();
    expect(h.api.sendMessage.mock.calls[0]?.[1].client_id).toBe("cid-e1");
    expect(h.api.sendMessage.mock.calls[1]?.[1].client_id).toBe("cid-e1");
  });

  it("reuses an uploaded media_id when a later upload fails mid-batch", async () => {
    const h = setup({
      seedFiles: {
        "cache://photo.jpg": "x".repeat(100),
        "cache://video.mp4": "y".repeat(200),
      },
    });
    await h.runner.start("u1");
    const enqueued = await h.store.enqueueEntry(
      "u1",
      {
        id: "multi",
        client_id: "cid-multi",
        chat_id: "chat-1",
        body: { client_id: "cid-multi", text: "both" },
      },
      [
        {
          asset: { uri: "cache://photo.jpg", name: "photo.jpg", type: "image/jpeg", size: 100 },
          kind: "image",
          file_name: "photo.jpg",
          mime: "image/jpeg",
          size_bytes: 100,
        },
        {
          asset: { uri: "cache://video.mp4", name: "video.mp4", type: "video/mp4", size: 200 },
          kind: "video",
          file_name: "video.mp4",
          mime: "video/mp4",
          size_bytes: 200,
        },
      ],
    );
    const entry = enqueued.entry!;
    expect(entry.media).toHaveLength(2);
    h.api.uploadMedia.mockResolvedValueOnce(mediaRef("media-first"));
    h.api.uploadMedia.mockRejectedValueOnce({ status: 0, code: "timeout" });
    await h.runner.flush();
    // First file uploaded and its media_id persisted; second failed -> retry queued.
    expect(h.api.uploadMedia).toHaveBeenCalledTimes(2);
    expect(h.api.sendMessage).not.toHaveBeenCalled();
    const persisted = h.store.getEntry("u1", "multi")!;
    expect(persisted.status).toBe("queued");
    expect(persisted.media[0]?.uploaded_media_id).toBe("media-first");
    expect(persisted.media[1]?.uploaded_media_id).toBeUndefined();
    expect(h.timerDelay()).toBe(2_000);

    // Back online: only the second file uploads; the same client id is sent.
    h.advance(2_000);
    h.api.uploadMedia.mockResolvedValueOnce(mediaRef("media-second"));
    await h.runner.flush();
    expect(h.api.uploadMedia).toHaveBeenCalledTimes(3);
    expect(
      (h.api.uploadMedia.mock.calls[2]?.[0] as OutboxMedia).file_name,
    ).toBe("video.mp4");
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    const body = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    expect(body.client_id).toBe("cid-multi");
    expect(body.media_ids).toEqual(["media-first", "media-second"]);
    expect(h.store.getEntry("u1", "multi")).toBeNull();
  });

  it("settles a timeout-after-accept without duplicating (same client id)", async () => {
    const h = setup();
    const timeout = { status: 0, code: "timeout" };
    const accepted = savedMessage({ client_id: "cid-e1", text: "hello" });
    h.api.sendMessage
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(accepted);
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    await h.runner.flush();
    await h.runner.flush({ ignoreBackoff: true });
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const firstBody = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    const secondBody = h.api.sendMessage.mock.calls[1]?.[1] as BetaMessageCreate;
    expect(firstBody.client_id).toBe("cid-e1");
    expect(secondBody.client_id).toBe("cid-e1");
    expect(h.store.getEntries("u1")).toEqual([]);
    const sentEvents = h.results.filter((event) => event.kind === "sent");
    expect(sentEvents).toHaveLength(1);
    if (sentEvents[0]?.kind === "sent") {
      expect(sentEvents[0].message.id).toBe(accepted.id);
    }
  });

  it("keeps retrying a 201 failed row with a retryable bridge error (same client id)", async () => {
    const h = setup();
    const failedRow = savedMessage(
      { client_id: "cid-e1", text: "hello" },
      {
        status: "failed",
        raw_metadata: {
          send_error: { code: "bridge_unavailable", message: "down", at: "x" },
        },
      },
    );
    h.api.sendMessage
      .mockResolvedValueOnce(failedRow)
      .mockResolvedValueOnce(savedMessage({ client_id: "cid-e1", text: "hello" }));
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    await h.runner.flush();
    const [queued] = h.store.getEntries("u1");
    expect(queued).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error: "down",
      next_attempt_at: h.now() + 2_000,
    });
    expect(h.timerDelay()).toBe(2_000);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    const retrying = h.results.find((event) => event.kind === "retrying");
    expect(retrying?.kind === "retrying" && retrying.serverMessage?.id).toBe(
      failedRow.id,
    );
    expect(h.results.some((event) => event.kind === "sent")).toBe(false);

    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const firstBody = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    const secondBody = h.api.sendMessage.mock.calls[1]?.[1] as BetaMessageCreate;
    expect(firstBody.client_id).toBe("cid-e1");
    expect(secondBody.client_id).toBe("cid-e1");
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
  });

  it("marks a 201 failed row with a permanent error failed and visible", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addPhoto(h, { id: "perm201", client_id: "cid-perm201" });
    h.api.sendMessage.mockResolvedValueOnce(
      savedMessage(
        { client_id: "cid-perm201", media_ids: ["media-1"] },
        {
          status: "failed",
          raw_metadata: {
            send_error: {
              code: "unsupported_capability",
              message: "bad format",
              at: "x",
            },
          },
        },
      ),
    );
    await h.runner.flush();
    const failed = h.store.getEntry("u1", "perm201")!;
    expect(failed.status).toBe("failed");
    expect(failed.last_error).toBe("bad format");
    expect(h.fs.files.has(`${OUTBOX_DIR}perm201/photo.jpg`)).toBe(true);
    expect(h.timerDelay()).toBeNull();
    const event = h.results.find((e) => e.kind === "failed");
    expect(event?.kind === "failed" && event.code).toBe("unsupported_capability");
    expect(
      event?.kind === "failed" &&
        (event.metadata as { send_error?: { code?: string } }).send_error?.code,
    ).toBe("unsupported_capability");
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("removes a 201 failed row that already has a remote id (dispatched, reconciled)", async () => {
    const h = setup();
    const failedRow = savedMessage(
      { client_id: "cid-e1", text: "hello" },
      {
        status: "failed",
        remote_id: "wa-remote-1",
        raw_metadata: {
          send_error: { code: "bridge_unavailable", message: "down", at: "x" },
        },
      },
    );
    h.api.sendMessage.mockResolvedValueOnce(failedRow);
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    await h.runner.flush();
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
    const sent = h.results.find((event) => event.kind === "sent");
    expect(sent?.kind === "sent" && sent.message.id).toBe(failedRow.id);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("accepts a 201 sent row as sent", async () => {
    const h = setup();
    const sentRow = savedMessage({ client_id: "cid-e1", text: "hello" });
    h.api.sendMessage.mockResolvedValueOnce(sentRow);
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    await h.runner.flush();
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    const sent = h.results.find((event) => event.kind === "sent");
    expect(sent?.kind === "sent" && sent.message.id).toBe(sentRow.id);
  });

  it("does not re-upload media after a network failure in the send step", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addPhoto(h, { id: "reuse-upload", client_id: "cid-reuse" });
    h.api.sendMessage.mockRejectedValueOnce({ status: 0, code: "network_error" });
    await h.runner.flush();
    expect(h.api.uploadMedia).toHaveBeenCalledTimes(1);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    const queued = h.store.getEntry("u1", "reuse-upload")!;
    expect(queued.media[0]?.uploaded_media_id).toBe("media-1");
    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.uploadMedia).toHaveBeenCalledTimes(1);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    expect(h.store.getEntry("u1", "reuse-upload")).toBeNull();
  });

  it("resumes a sending entry left over from a killed app", async () => {
    const h = setup();
    await h.runner.start("u1");
    // Simulate a crash mid-send: write a sending entry directly to kv.
    const kv = memoryKv();
    await kv.setItem(
      "ppipac.outbox.v1:u1",
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "stale",
            client_id: "cid-stale",
            user_id: "u1",
            chat_id: "chat-1",
            body: { client_id: "cid-stale", text: "after crash" },
            media: [],
            created_at: 100,
            attempts: 0,
            status: "sending",
          },
        ],
      }),
    );
    const fs = memoryFs();
    const store2 = createOutboxStore({ kv, fs, outboxDir: OUTBOX_DIR });
    const sends: BetaMessageCreate[] = [];
    const runner2 = createOutboxRunner({
      store: store2,
      getUser: () => "u1",
      isUnlocked: () => true,
      sendMessage: async (_chatId, body) => {
        sends.push(body);
        return savedMessage(body);
      },
      now: () => 1_000_000,
      schedule: () => ({ cancel() {} }),
    });
    await runner2.start("u1");
    expect(store2.getEntry("u1", "stale")?.status).toBe("queued");
    await runner2.flush();
    expect(sends).toHaveLength(1);
    expect(sends[0]?.client_id).toBe("cid-stale");
    expect(store2.getEntries("u1")).toEqual([]);
    h.runner.stop();
  });

  it("downgrades a refused native private reply to clean fallback text once", async () => {
    const h = setup();
    await h.runner.start("u1");
    const snapshot = {
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Friends",
      source_sender_name: "Ada",
      source_sender_id: "u2",
      source_message_id: "group-msg-1",
      source_remote_id: null,
      source_kind: "text",
      source_text_snapshot: "hello there",
      source_media_kind: null,
      source_view_once: false,
      source_deleted: false,
    } as const;
    await h.store.enqueueEntry("u1", {
      id: "private-1",
      client_id: "cid-private",
      chat_id: "chat-1",
      body: {
        client_id: "cid-private",
        text: "my reply",
        private_reply_message_id: "group-msg-1",
        private_reply_snapshot: snapshot,
      },
    });
    h.api.sendMessage
      .mockRejectedValueOnce({
        status: 409,
        code: "private_reply_unsupported",
        message: "unsupported",
      })
      .mockResolvedValueOnce(
        savedMessage({
          client_id: "cid-private",
          text: "↪︎ Ada (Friends): hello there\n\nmy reply",
        }),
      );
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const first = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    const second = h.api.sendMessage.mock.calls[1]?.[1] as BetaMessageCreate;
    expect(first.private_reply_message_id).toBe("group-msg-1");
    expect(first).not.toHaveProperty("private_reply_snapshot");
    expect(second).not.toHaveProperty("private_reply_message_id");
    expect(second).not.toHaveProperty("private_reply_snapshot");
    expect(second.client_id).toBe("cid-private");
    expect(second.text).toBe("↪︎ Ada (Friends): hello there\n\nmy reply");
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
    const downgradedIndex = h.results.findIndex(
      (event) => event.kind === "downgraded",
    );
    const sentIndex = h.results.findIndex((event) => event.kind === "sent");
    expect(downgradedIndex).toBeGreaterThanOrEqual(0);
    expect(sentIndex).toBeGreaterThan(downgradedIndex);
    expect(h.results[downgradedIndex]).toMatchObject({
      kind: "downgraded",
      reason: "private_reply",
    });
  });

  it("keeps native private reply fields and client id across retryable failures", async () => {
    const h = setup();
    await h.runner.start("u1");
    await h.store.enqueueEntry("u1", {
      id: "private-retry",
      client_id: "cid-private-retry",
      chat_id: "chat-1",
      body: {
        client_id: "cid-private-retry",
        text: "my reply",
        private_reply_message_id: "group-msg-1",
        private_reply_snapshot: {
          private_reply: true,
          source_chat_id: "group-1",
          source_chat_title: "Friends",
          source_sender_name: "Ada",
          source_sender_id: "u2",
          source_message_id: "group-msg-1",
          source_remote_id: null,
          source_kind: "text",
          source_text_snapshot: "hello there",
          source_media_kind: null,
          source_view_once: false,
          source_deleted: false,
        },
      },
    });
    h.api.sendMessage
      .mockRejectedValueOnce({ status: 0, code: "network_error" })
      .mockResolvedValueOnce(
        savedMessage({
          client_id: "cid-private-retry",
          text: "my reply",
        }),
      );
    await h.runner.flush();
    const queued = h.store.getEntry("u1", "private-retry")!;
    expect(queued.status).toBe("queued");
    expect(queued.body.private_reply_message_id).toBe("group-msg-1");
    expect(queued.body.private_reply_snapshot).toBeDefined();
    expect(h.timerDelay()).toBe(2_000);
    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const first = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    const second = h.api.sendMessage.mock.calls[1]?.[1] as BetaMessageCreate;
    for (const call of [first, second]) {
      expect(call.client_id).toBe("cid-private-retry");
      expect(call.private_reply_message_id).toBe("group-msg-1");
      expect(call).not.toHaveProperty("private_reply_snapshot");
    }
    expect(h.results.some((event) => event.kind === "downgraded")).toBe(false);
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("keeps the downgraded fallback body when its own send fails retryably", async () => {
    const h = setup();
    await h.runner.start("u1");
    await h.store.enqueueEntry("u1", {
      id: "private-2",
      client_id: "cid-private-2",
      chat_id: "chat-1",
      body: {
        client_id: "cid-private-2",
        text: "my reply",
        private_reply_message_id: "group-msg-1",
        private_reply_snapshot: {
          private_reply: true,
          source_chat_id: "group-1",
          source_chat_title: "Friends",
          source_sender_name: "Ada",
          source_sender_id: "u2",
          source_message_id: "group-msg-1",
          source_remote_id: null,
          source_kind: "text",
          source_text_snapshot: "hello there",
          source_media_kind: null,
          source_view_once: false,
          source_deleted: false,
        },
      },
    });
    h.api.sendMessage
      .mockRejectedValueOnce({ status: 409, code: "private_reply_unsupported" })
      .mockRejectedValueOnce({ status: 0, code: "network_error" })
      .mockResolvedValueOnce(
        savedMessage({
          client_id: "cid-private-2",
          text: "↪︎ Ada (Friends): hello there\n\nmy reply",
        }),
      );
    await h.runner.flush();
    const queued = h.store.getEntry("u1", "private-2")!;
    expect(queued.status).toBe("queued");
    expect(queued.body).not.toHaveProperty("private_reply_message_id");
    expect(queued.body).not.toHaveProperty("private_reply_snapshot");
    expect(queued.body.text).toBe("↪︎ Ada (Friends): hello there\n\nmy reply");
    expect(h.timerDelay()).toBe(2_000);
    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(3);
    const third = h.api.sendMessage.mock.calls[2]?.[1] as BetaMessageCreate;
    expect(third.client_id).toBe("cid-private-2");
    expect(third).not.toHaveProperty("private_reply_message_id");
    expect(third.text).toBe("↪︎ Ada (Friends): hello there\n\nmy reply");
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("marks permanent 4xx failures and retries with the same client_id on demand", async () => {
    const h = setup();
    await h.runner.start("u1");
    const entry = await addPhoto(h, { id: "perm", client_id: "cid-perm" });
    h.api.sendMessage.mockRejectedValueOnce({
      status: 400,
      code: "bad_request",
      message: "nope",
    });
    await h.runner.flush();
    const failed = h.store.getEntry("u1", "perm")!;
    expect(failed.status).toBe("failed");
    expect(failed.last_error).toBe("nope");
    // The local media copy is retained for failed-bubble retries; cleanup
    // happens on sent/cancel/delete/clear/orphan GC instead.
    expect(h.fs.files.has(`${OUTBOX_DIR}${entry.id}/photo.jpg`)).toBe(true);
    expect(failed.media[0]?.uploaded_media_id).toBe("media-1");
    const failedEvent = h.results.find((event) => event.kind === "failed");
    expect(failedEvent?.kind).toBe("failed");
    if (failedEvent?.kind === "failed") {
      expect(failedEvent.code).toBe("bad_request");
      expect(
        (failedEvent.metadata as { send_error?: { code?: string } }).send_error
          ?.code,
      ).toBe("bad_request");
    }
    expect(h.timerDelay()).toBeNull();
    // Manual Try again: same client id, no re-upload, succeeds.
    h.api.uploadMedia.mockClear();
    const retried = await h.runner.retryEntry("cid-perm");
    expect(retried).toBe(true);
    expect(h.store.getEntry("u1", "perm")).toBeNull();
    expect(h.api.uploadMedia).not.toHaveBeenCalled();
    expect(h.api.sendMessage.mock.calls[1]?.[1].client_id).toBe("cid-perm");
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
    // Sent removes the entry and its retained media copy.
    expect(h.fs.files.has(`${OUTBOX_DIR}${entry.id}/photo.jpg`)).toBe(false);
  });

  it("retains media after a permanent upload failure and re-enqueues it on retry/delete", async () => {
    const h = setup();
    await h.runner.start("u1");
    const entry = await addPhoto(h, { id: "upfail", client_id: "cid-upfail" });
    const localFile = `${OUTBOX_DIR}${entry.id}/photo.jpg`;
    h.api.uploadMedia.mockRejectedValueOnce({
      status: 413,
      code: "payload_too_large",
      message: "too large",
    });
    await h.runner.flush();
    const failed = h.store.getEntry("u1", "upfail")!;
    expect(failed.status).toBe("failed");
    expect(failed.media[0]?.uploaded_media_id).toBeUndefined();
    expect(h.fs.files.has(localFile)).toBe(true);
    const failedEvent = h.results.find((event) => event.kind === "failed");
    expect(failedEvent?.kind === "failed" && failedEvent.code).toBe(
      "payload_too_large",
    );
    // Re-enqueue works because the local file is still present.
    await h.runner.retryEntry("cid-upfail");
    expect(h.api.uploadMedia).toHaveBeenCalledTimes(2);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.store.getEntry("u1", "upfail")).toBeNull();
    expect(h.fs.files.has(localFile)).toBe(false);

    // Deleting/cancelling a failed entry removes its retained media copy.
    const second = await addPhoto(h, {
      id: "todelete",
      client_id: "cid-todelete",
    });
    h.api.sendMessage.mockRejectedValueOnce({
      status: 400,
      code: "bad_request",
      message: "nope",
    });
    await h.runner.flush();
    const secondFile = `${OUTBOX_DIR}${second.id}/photo.jpg`;
    expect(h.store.getEntry("u1", "todelete")?.status).toBe("failed");
    expect(h.fs.files.has(secondFile)).toBe(true);
    await h.store.removeEntry("u1", "todelete", { deleteMedia: true });
    expect(h.fs.files.has(secondFile)).toBe(false);
  });

  it("sends the rest of a batch when one photo is refused, also after a restart", async () => {
    const h = setup();
    await h.runner.start("u1");
    for (const id of ["a", "b", "c", "d"]) {
      await addPhoto(h, { id, client_id: `cid-${id}` });
    }
    h.api.uploadMedia
      .mockResolvedValueOnce(mediaRef("m-a"))
      .mockRejectedValueOnce({ status: 413, code: "file_too_large" });
    await h.runner.flush();
    const sent = () =>
      h.api.sendMessage.mock.calls.map((call) => call[1].client_id);
    expect(sent()).toEqual(["cid-a", "cid-c", "cid-d"]);
    expect(h.store.getEntries("u1").map((entry) => entry.id)).toEqual(["b"]);
    expect(h.store.getEntry("u1", "b")?.status).toBe("failed");

    // A queue stored with a refused head must not stay stuck either.
    await addPhoto(h, { id: "e", client_id: "cid-e" });
    h.runner.stop();
    await h.runner.start("u1");
    await h.runner.flush();
    expect(sent()).toEqual(["cid-a", "cid-c", "cid-d", "cid-e"]);

    // Try again still works for the refused one.
    await h.runner.retryEntry("b");
    expect(sent().at(-1)).toBe("cid-b");
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("marks a missing local file failed with a clear error instead of uploading", async () => {
    const h = setup();
    await h.runner.start("u1");
    const entry = await addPhoto(h, { id: "gone", client_id: "cid-gone" });
    h.fs.files.delete(entry.media[0]!.local_uri);
    await h.runner.flush();
    expect(h.api.uploadMedia).not.toHaveBeenCalled();
    expect(h.api.sendMessage).not.toHaveBeenCalled();
    const failed = h.store.getEntry("u1", "gone")!;
    expect(failed.status).toBe("failed");
    const event = h.results.find((e) => e.kind === "failed");
    expect(event?.kind === "failed" && event.code).toBe("outbox_media_missing");
  });

  it("pauses entries on vault lock and resumes with the same client id on unlock", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "e1", client_id: "cid-lock" });
    await h.runner.pause();
    expect(h.store.getEntry("u1", "e1")?.status).toBe("paused_locked");
    await h.runner.flush();
    expect(h.api.sendMessage).not.toHaveBeenCalled();
    await h.runner.resume();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.api.sendMessage.mock.calls[0]?.[1].client_id).toBe("cid-lock");
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("turns a 423/401 response into paused_locked", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "e1" });
    h.api.sendMessage.mockRejectedValueOnce({ status: 423, code: "locked" });
    await h.runner.flush();
    expect(h.store.getEntry("u1", "e1")?.status).toBe("paused_locked");
    expect(h.results.some((event) => event.kind === "paused")).toBe(true);
    // Auth/locked pause never auto-retries on a timer while locally unlocked.
    expect(h.timerDelay()).toBeNull();
    expect(h.runner.isPaused()).toBe(true);
  });

  it("persistent paused 201 rows do not loop; resume on auth change or manual retry", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "p1", client_id: "cid-p1" });
    const unauthorized = () =>
      savedMessage(
        { client_id: "cid-p1", text: "hello" },
        {
          status: "failed",
          raw_metadata: {
            send_error: {
              code: "unauthorized",
              message: "auth expired",
              at: "x",
            },
          },
        },
      );
    h.api.sendMessage
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(savedMessage({ client_id: "cid-p1", text: "hello" }));
    await h.runner.flush();
    const paused = h.store.getEntry("u1", "p1")!;
    expect(paused.status).toBe("paused_locked");
    expect(paused.attempts).toBe(1);
    expect(h.results.some((event) => event.kind === "paused")).toBe(true);
    expect(h.timerDelay()).toBeNull();
    expect(h.runner.isPaused()).toBe(true);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);

    // No timer fired, no tight loop, kicks while paused stay quiet.
    h.advance(10_000);
    expect(h.timerDelay()).toBeNull();
    await h.runner.kick({ ignoreBackoff: true });
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);

    // Auth state-change/unlock trigger calls resume(): one more attempt, which
    // is still unauthorized and pauses again without scheduling a timer.
    await h.runner.resume();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const stillPaused = h.store.getEntry("u1", "p1")!;
    expect(stillPaused.status).toBe("paused_locked");
    expect(stillPaused.attempts).toBe(2);
    expect(h.timerDelay()).toBeNull();
    expect(h.runner.isPaused()).toBe(true);

    // Manual retry requeues just this entry, unfreezes the worker and sends.
    expect(await h.runner.retryEntry("cid-p1")).toBe(true);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(3);
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
  });

  it("manual retry resumes only the retried entry, not every paused entry", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "a1", client_id: "cid-a", chat_id: "c1", text: "a" });
    await addText(h, { id: "b1", client_id: "cid-b", chat_id: "c2", text: "b" });
    h.api.sendMessage
      .mockResolvedValueOnce(
        savedMessage(
          { client_id: "cid-a", text: "a" },
          {
            status: "failed",
            raw_metadata: {
              send_error: { code: "unauthorized", message: "no", at: "x" },
            },
          },
        ),
      )
      .mockResolvedValue(savedMessage({ client_id: "cid-a", text: "a" }));
    await h.runner.flush();
    expect(h.store.getEntry("u1", "a1")?.status).toBe("paused_locked");
    await h.store.mutate("u1", (entries) =>
      entries.map((entry) =>
        entry.id === "b1" ? { ...entry, status: "paused_locked" as const } : entry,
      ),
    );
    // Retry only a1: b1 stays paused (no resumeAll spam), then auth change
    // resumes b1 and sends it.
    await h.runner.retryEntry("cid-a");
    expect(h.store.getEntry("u1", "a1")).toBeNull();
    expect(h.store.getEntry("u1", "b1")?.status).toBe("paused_locked");
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    await h.runner.resume();
    expect(h.store.getEntry("u1", "b1")).toBeNull();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(3);
  });

  it("rolls back a failed sending→queued persist and continues FIFO after recovery", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, {
      id: "head",
      client_id: "cid-head",
      chat_id: "c1",
      created_at: 100,
      text: "first",
    });
    await addText(h, {
      id: "next",
      client_id: "cid-next",
      chat_id: "c2",
      created_at: 200,
      text: "second",
    });
    let failWrites = false;
    const realSetItem = h.kv.setItem.bind(h.kv);
    h.kv.setItem = async (key, value) => {
      if (failWrites) throw new Error("disk full");
      return realSetItem(key, value);
    };
    h.api.sendMessage.mockImplementationOnce(async () => {
      failWrites = true;
      throw { status: 0, code: "network_error" };
    });
    await h.runner.flush();
    // The failed sending→queued persist rolled the head back to queued, not a
    // wedged sending/uploading state; runner scheduled a bounded retry.
    expect(h.store.getEntry("u1", "head")?.status).toBe("queued");
    expect(h.store.getPersistError("u1")).toBeTruthy();
    expect(h.timerDelay()).toBe(2_000);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.api.sendMessage.mock.calls[0]?.[1].client_id).toBe("cid-head");

    failWrites = false;
    h.advance(2_000);
    h.runTimer();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.store.getPersistError("u1")).toBeNull();
    expect(h.sends.map((send) => (send.body.text as string))).toEqual([
      "first",
      "second",
    ]);
  });

  it("stops on a locked 201 failed row and resumes when unlock triggers resume()", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "p2", client_id: "cid-p2" });
    h.api.sendMessage.mockImplementationOnce(async (_chatId, body) => {
      h.setUnlocked(false);
      return savedMessage(body, {
        status: "failed",
        raw_metadata: {
          send_error: { code: "locked", message: "vault locked", at: "x" },
        },
      });
    });
    await h.runner.flush();
    expect(h.store.getEntry("u1", "p2")?.status).toBe("paused_locked");
    expect(h.timerDelay()).toBeNull();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    // Kicks while still locked must not send.
    await h.runner.flush({ ignoreBackoff: true });
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    // Auth unlock trigger calls resume(): entry requeues and flushes.
    h.setUnlocked(true);
    await h.runner.resume();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(
      h.api.sendMessage.mock.calls.map(
        (call) => (call[1] as BetaMessageCreate).client_id,
      ),
    ).toEqual(["cid-p2", "cid-p2"]);
  });

  it("cancelling while sending stops reconciliation and cleans media", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addPhoto(h, { id: "cancel", client_id: "cid-cancel" });
    let resolveSend!: (message: BetaMessage) => void;
    let capturedBody: BetaMessageCreate | null = null;
    h.api.sendMessage.mockImplementationOnce(
      (_chatId: string, body: BetaMessageCreate) => {
        capturedBody = body;
        return new Promise<BetaMessage>((resolve) => {
          resolveSend = resolve;
        });
      },
    );
    const flushing = h.runner.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(capturedBody).not.toBeNull();
    // Cancel while the HTTP request is in flight.
    await h.store.removeEntry("u1", "cancel", { deleteMedia: true });
    resolveSend(savedMessage(capturedBody!));
    await flushing;
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.results.some((event) => event.kind === "sent")).toBe(false);
  });

  it("keeps per-chat FIFO and order across chats", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "c1-first", chat_id: "c1", created_at: 100, text: "1" });
    await addText(h, { id: "c1-second", chat_id: "c1", created_at: 200, text: "2" });
    await addText(h, { id: "c2-only", chat_id: "c2", created_at: 150, text: "3" });
    const order: string[] = [];
    h.api.sendMessage.mockImplementation(async (_chatId, body) => {
      order.push(String(body.text));
      return savedMessage(body);
    });
    await h.runner.flush();
    expect(order).toEqual(["1", "3", "2"]);
  });

  it("single-flight guard prevents concurrent duplicate sends", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "one" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.api.sendMessage.mockImplementation(async (_chatId, body) => {
      await gate;
      return savedMessage(body);
    });
    const first = h.runner.flush();
    const second = h.runner.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("retrying a failed text entry reuses its client_id", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "t1", client_id: "cid-t1" });
    h.api.sendMessage.mockRejectedValueOnce({ status: 422, code: "unprocessable" });
    await h.runner.flush();
    expect(h.store.getEntry("u1", "t1")?.status).toBe("failed");
    await h.runner.retryEntry("cid-t1");
    expect(h.store.getEntry("u1", "t1")).toBeNull();
    expect(h.api.sendMessage.mock.calls[1]?.[1].client_id).toBe("cid-t1");
  });

  it("keeps paused on a failed resume persist and retries resume after recovery", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "rp1", client_id: "cid-rp1" });
    h.api.sendMessage.mockResolvedValueOnce(
      savedMessage(
        { client_id: "cid-rp1", text: "hello" },
        {
          status: "failed",
          raw_metadata: {
            send_error: { code: "unauthorized", message: "auth", at: "x" },
          },
        },
      ),
    );
    await h.runner.flush();
    expect(h.store.getEntry("u1", "rp1")?.status).toBe("paused_locked");
    expect(h.runner.isPaused()).toBe(true);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);

    let failWrites = false;
    const realSetItem = h.kv.setItem.bind(h.kv);
    h.kv.setItem = async (key, value) => {
      if (failWrites) throw new Error("disk full");
      return realSetItem(key, value);
    };
    failWrites = true;
    await expect(h.runner.resume()).rejects.toMatchObject({
      code: "persist_failed",
    });
    // Stay paused; rows stay paused_locked and no timer/kick can spin them.
    expect(h.runner.isPaused()).toBe(true);
    expect(h.store.getEntry("u1", "rp1")?.status).toBe("paused_locked");
    expect(h.timerDelay()).toBeNull();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    await h.runner.kick({ ignoreBackoff: true });
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);

    failWrites = false;
    await h.runner.resume();
    expect(h.runner.isPaused()).toBe(false);
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
  });

  it("treats a 201 pending row WITH a remote_id as accepted and sends immediately", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "accepted1", client_id: "cid-accepted1" });
    const pendingRow = savedMessage(
      { client_id: "cid-accepted1", text: "hello" },
      { status: "pending", remote_id: "wa-remote-1" },
    );
    h.api.sendMessage.mockResolvedValueOnce(pendingRow);
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
    expect(h.results.some((event) => event.kind === "retrying")).toBe(false);
    const sent = h.results.find((event) => event.kind === "sent");
    expect(sent?.kind).toBe("sent");
    if (sent?.kind === "sent") {
      expect(sent.message.status).toBe("sent");
      expect(sent.message.remote_id).toBe("wa-remote-1");
    }
  });

  it("handles a 201 delivered/sent row without retrying or duplicating", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "delivered1", client_id: "cid-delivered1" });
    const delivered = savedMessage(
      { client_id: "cid-delivered1", text: "hello" },
      { status: "delivered", remote_id: "wa-remote-2" },
    );
    h.api.sendMessage.mockResolvedValueOnce(delivered);
    await h.runner.flush();
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
    expect(h.results.some((event) => event.kind === "retrying")).toBe(false);
    const sent = h.results.find((event) => event.kind === "sent");
    expect(sent?.kind).toBe("sent");
    if (sent?.kind === "sent") {
      expect(sent.message.status).toBe("delivered");
    }
  });

  it("treats a 201 pending row flagged dispatch_uncertain as uncertain even with a remote_id", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "uncertain1", client_id: "cid-uncertain1" });
    h.api.sendMessage.mockResolvedValueOnce(
      savedMessage(
        { client_id: "cid-uncertain1", text: "hello" },
        {
          status: "pending",
          remote_id: "wa-remote-3",
          raw_metadata: { dispatch_uncertain: true },
        },
      ),
    );
    await h.runner.flush();
    expect(h.store.getEntry("u1", "uncertain1")).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error_code: "pending",
    });
    expect(h.timerDelay()).toBe(2_000);
    expect(h.results.some((event) => event.kind === "sent")).toBe(false);
  });

  it("treats a pending 201 row with no remote_id as uncertain, retries and reconciles", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "pending1", client_id: "cid-pending1" });
    const pendingRow = savedMessage(
      { client_id: "cid-pending1", text: "hello" },
      { status: "pending", remote_id: null },
    );
    const sentRow = savedMessage(
      { client_id: "cid-pending1", text: "hello" },
      { status: "sent", remote_id: "wa-remote-1" },
    );
    h.api.sendMessage
      .mockResolvedValueOnce(pendingRow)
      .mockResolvedValueOnce(sentRow);
    await h.runner.flush();
    const [queued] = h.store.getEntries("u1");
    expect(queued).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error_code: "pending",
      next_attempt_at: h.now() + 2_000,
    });
    expect(h.timerDelay()).toBe(2_000);
    expect(h.results.some((event) => event.kind === "sent")).toBe(false);
    const retrying = h.results.find((event) => event.kind === "retrying");
    expect(retrying?.kind === "retrying" && retrying.serverMessage?.id).toBe(
      pendingRow.id,
    );
    expect(h.api.sendMessage).toHaveBeenCalledTimes(1);

    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
    const firstBody = h.api.sendMessage.mock.calls[0]?.[1] as BetaMessageCreate;
    const secondBody = h.api.sendMessage.mock.calls[1]?.[1] as BetaMessageCreate;
    expect(firstBody.client_id).toBe("cid-pending1");
    expect(secondBody.client_id).toBe("cid-pending1");
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
    expect(h.results.filter((event) => event.kind === "sent")).toHaveLength(1);
  });

  it("keeps retrying a 201 failed unconfirmed row with the same client_id", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "unc1", client_id: "cid-unc1" });
    const unconfirmed = savedMessage(
      { client_id: "cid-unc1", text: "hello" },
      {
        status: "failed",
        raw_metadata: {
          send_error: {
            code: "unconfirmed",
            message: "no send response from the bridge",
            at: "x",
          },
        },
      },
    );
    h.api.sendMessage
      .mockResolvedValueOnce(unconfirmed)
      .mockResolvedValueOnce(savedMessage({ client_id: "cid-unc1", text: "hello" }));
    await h.runner.flush();
    const [queued] = h.store.getEntries("u1");
    expect(queued?.status).toBe("queued");
    expect(queued?.attempts).toBe(1);
    expect(queued?.last_error_code).toBe("unconfirmed");
    expect(h.results.some((event) => event.kind === "failed")).toBe(false);
    h.advance(2_000);
    await h.runner.flush();
    expect(h.api.sendMessage.mock.calls.map((call) => call[1].client_id)).toEqual([
      "cid-unc1",
      "cid-unc1",
    ]);
    expect(h.store.getEntries("u1")).toEqual([]);
  });

  it("kick({ignoreBackoff:true}) flushes past a stale 60 s backoff and success clears the timer", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "slow", client_id: "cid-slow" });
    h.api.sendMessage.mockRejectedValue({ status: 0, code: "network_error" });
    await h.runner.flush();
    for (let attempt = 2; attempt <= 4; attempt += 1) {
      h.advance(h.timerDelay() ?? 0);
      h.runTimer();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const backedOff = h.store.getEntry("u1", "slow")!;
    expect(backedOff.attempts).toBe(4);
    expect(backedOff.next_attempt_at).toBe(h.now() + 60_000);
    expect(h.timerDelay()).toBe(60_000);
    const callsBefore = h.api.sendMessage.mock.calls.length;

    h.api.sendMessage.mockResolvedValueOnce(
      savedMessage({ client_id: "cid-slow", text: "hello" }),
    );
    // No time advance: the explicit trigger ignores the stale 60 s wait.
    await h.runner.kick({ ignoreBackoff: true });
    expect(h.api.sendMessage.mock.calls.length).toBe(callsBefore + 1);
    expect(h.store.getEntries("u1")).toEqual([]);
    expect(h.timerDelay()).toBeNull();
  });

  it("persists an uncertain pending entry across an app restart", async () => {
    const h = setup();
    await h.runner.start("u1");
    await addText(h, { id: "persist1", client_id: "cid-persist1" });
    h.api.sendMessage.mockResolvedValueOnce(
      savedMessage(
        { client_id: "cid-persist1", text: "hello" },
        { status: "pending", remote_id: null },
      ),
    );
    await h.runner.flush();
    expect(h.store.getEntry("u1", "persist1")?.status).toBe("queued");
    h.runner.stop();

    const store2 = createOutboxStore({
      kv: h.kv,
      fs: h.fs,
      outboxDir: OUTBOX_DIR,
      now: () => 1_002_000,
      logError: () => {},
    });
    const sends: BetaMessageCreate[] = [];
    const runner2 = createOutboxRunner({
      store: store2,
      getUser: () => "u1",
      isUnlocked: () => true,
      sendMessage: async (_chatId, body) => {
        sends.push(body);
        return savedMessage(body);
      },
      now: () => 1_002_000,
      schedule: () => ({ cancel() {} }),
    });
    await runner2.start("u1");
    expect(store2.getEntry("u1", "persist1")).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error_code: "pending",
    });
    await runner2.flush();
    expect(sends.map((body) => body.client_id)).toEqual(["cid-persist1"]);
    expect(store2.getEntries("u1")).toEqual([]);
  });
});
