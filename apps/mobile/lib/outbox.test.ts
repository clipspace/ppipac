import { describe, expect, it } from "vitest";

import {
  OUTBOX_BACKOFF_MS,
  OUTBOX_MAX_BYTES,
  OUTBOX_MAX_ENTRIES,
  checkOutboxQuota,
  classifyOutboxFailure,
  enqueueOutboxEntry,
  findOutboxEntryByClientId,
  markOutboxFailed,
  markOutboxPaused,
  markOutboxRetryable,
  markOutboxSending,
  markOutboxSent,
  markOutboxUploading,
  nextAttemptAt,
  nextOutboxWakeAt,
  orderOutboxEntries,
  outboxHoldsChat,
  outboxAttention,
  outboxNextAttentionAt,
  outboxRetrying,
  outboxCounts,
  outboxErrorCode,
  outboxErrorText,
  decodeOutboxLocalMediaMarker,
  encodeOutboxLocalMediaMarker,
  isOutboxLocalMediaMarker,
  isOutboxUncertainPending,
  outboxSendBody,
  outboxSendErrorMetadata,
  parseServerSendError,
  pauseOutboxEntries,
  requeueFailedOutboxEntry,
  resetStaleOutboxEntries,
  resumePausedOutboxEntries,
  retryDelayMs,
  selectNextOutboxEntry,
  updateOutboxMedia,
  type OutboxEntry,
} from "./outbox";
import type { BetaMessage } from "./types";

function entry(
  id: string,
  overrides: Partial<OutboxEntry> = {},
): OutboxEntry {
  return {
    id,
    client_id: `client-${id}`,
    user_id: "u1",
    chat_id: "chat-1",
    body: { client_id: `client-${id}`, text: id },
    media: [],
    created_at: 100,
    attempts: 0,
    status: "queued",
    ...overrides,
  };
}

describe("failure classification", () => {
  it("retries network, timeout, 5xx, bridge down and rate limits", () => {
    for (const error of [
      { status: 0, code: "network_error" },
      { status: 0, code: "timeout" },
      { status: 0, code: "aborted" },
      { status: 0, code: "abort" },
      { status: 0, code: "econnrefused" },
      { status: 500, code: "internal_error" },
      { status: 502, code: "bridge_unavailable" },
      { status: 503, code: "unavailable" },
      { status: 0, code: "not_connected" },
      { status: 429, code: "rate_limited" },
      { status: 408, code: "timeout" },
      { code: "unconfirmed" },
      { code: "http_502" },
      { code: "http_503" },
      { code: "http_408" },
      { code: "http_500" },
      { code: "bridge_error" },
      { code: "bridge_timeout" },
      { code: "internal_error" },
      { status: 500, code: "internal_error" },
    ]) {
      expect(classifyOutboxFailure(error), JSON.stringify(error)).toBe(
        "retryable",
      );
    }
  });

  it("pauses on vault/auth lock", () => {
    for (const error of [
      { status: 401, code: "unauthorized" },
      { status: 423, code: "locked" },
      { status: 0, code: "locked" },
      { status: 400, code: "unauthorized" },
      { code: "http_401" },
    ]) {
      expect(classifyOutboxFailure(error), JSON.stringify(error)).toBe(
        "paused",
      );
    }
  });

  it("permanently fails 4xx validation, too-large and local errors", () => {
    for (const error of [
      { status: 400, code: "bad_request" },
      { status: 404, code: "not_found" },
      { status: 409, code: "unsupported_capability" },
      { status: 413, code: "payload_too_large" },
      { status: 422, code: "unprocessable" },
      { code: "bridge_config" },
      { code: "http_400" },
      { status: 0, code: "not_configured" },
      new Error("local bug"),
      null,
      "boom",
    ]) {
      expect(classifyOutboxFailure(error), String(error)).toBe("permanent");
    }
  });

  it("gives permanent domain codes precedence over a 5xx status fallback", () => {
    expect(
      classifyOutboxFailure({ status: 502, code: "bridge_config" }),
    ).toBe("permanent");
    expect(
      classifyOutboxFailure({ status: 500, code: "internal_error" }),
    ).toBe("retryable");
    expect(
      classifyOutboxFailure({ status: 503, code: "internal_error" }),
    ).toBe("retryable");
    expect(
      classifyOutboxFailure({ status: 502, code: "bridge_unavailable" }),
    ).toBe("retryable");
    expect(
      classifyOutboxFailure({ status: 500, code: "payload_too_large" }),
    ).toBe("permanent");
    expect(
      classifyOutboxFailure({ status: 502, code: "unsupported_capability" }),
    ).toBe("permanent");
  });

  it("derives stable send_error metadata", () => {
    expect(outboxErrorCode({ status: 413, code: "payload_too_large" })).toBe(
      "payload_too_large",
    );
    expect(outboxErrorCode({ status: 418 })).toBe("http_418");
    expect(outboxErrorCode(new Error("x"))).toBe("outbox_failed");
    expect(outboxErrorText({ code: "too_large", message: "too big" })).toBe(
      "too big",
    );
    expect(outboxErrorText({ code: "too_large" })).toBe("too_large");
    const meta = outboxSendErrorMetadata(
      { status: 413, code: "payload_too_large" },
      1_700_000_000_000,
    ) as { send_error: { code: string; message: string; at: string } };
    expect(meta.send_error.code).toBe("payload_too_large");
    expect(meta.send_error.at).toBe(new Date(1_700_000_000_000).toISOString());
  });
});

describe("backoff schedule", () => {
  it("uses 2s / 5s / 15s / 60s and caps at 60s", () => {
    expect(OUTBOX_BACKOFF_MS).toEqual([2_000, 5_000, 15_000, 60_000]);
    expect(retryDelayMs(1)).toBe(2_000);
    expect(retryDelayMs(2)).toBe(5_000);
    expect(retryDelayMs(3)).toBe(15_000);
    expect(retryDelayMs(4)).toBe(60_000);
    expect(retryDelayMs(5)).toBe(60_000);
    expect(retryDelayMs(50)).toBe(60_000);
    expect(retryDelayMs(0)).toBe(2_000);
    expect(nextAttemptAt(10_000, 2)).toBe(15_000);
  });

  it("increments attempts and stores next_attempt_at on retryable failure", () => {
    const first = markOutboxRetryable(
      [entry("a")],
      "a",
      { status: 0, code: "network_error" },
      1_000,
    )[0]!;
    expect(first.status).toBe("queued");
    expect(first.attempts).toBe(1);
    expect(first.next_attempt_at).toBe(3_000);
    expect(first.last_error).toBeTruthy();
    const second = markOutboxRetryable(
      [first],
      "a",
      { status: 0, code: "timeout" },
      3_000,
    )[0]!;
    expect(second.attempts).toBe(2);
    expect(second.next_attempt_at).toBe(8_000);
  });
});

describe("enqueue and ordering", () => {
  it("adds an entry with one client id and strips body media ids", () => {
    const result = enqueueOutboxEntry(
      [],
      {
        user_id: "u1",
        chat_id: "c1",
        body: {
          client_id: "cid-1",
          text: "hello",
          reply_to: "m0",
          media_ids: ["m1"],
          mentions: ["p1"],
          mention_all: true,
        },
        media: [
          {
            file_name: "a.jpg",
            mime: "image/jpeg",
            local_uri: "file:///doc/outbox/x/a.jpg",
            kind: "image",
            size_bytes: 10,
          },
        ],
      },
      { now: 5_000, idFactory: () => "entry-1" },
    );
    expect(result.duplicate).toBeNull();
    expect(result.entry).toMatchObject({
      id: "entry-1",
      client_id: "cid-1",
      status: "queued",
      created_at: 5_000,
      attempts: 0,
    });
    expect(result.entry?.body.reply_to).toBe("m0");
    expect(result.entry?.body.mentions).toEqual(["p1"]);
    expect(result.entry?.body.mention_all).toBe(true);
    expect(result.entry?.body.media_ids).toBeUndefined();
    expect(result.entry?.media[0]?.local_uri).toBe(
      "file:///doc/outbox/x/a.jpg",
    );
    // Send body recombines uploaded media ids + client id.
    const sent = outboxSendBody({
      ...result.entry!,
      media: [
        { ...result.entry!.media[0]!, uploaded_media_id: "server-media" },
      ],
    });
    expect(sent.client_id).toBe("cid-1");
    expect(sent.media_ids).toEqual(["server-media"]);
    expect(sent.text).toBe("hello");
    expect(sent.reply_to).toBe("m0");
  });

  it("strips the local private-reply snapshot but keeps the native source id", () => {
    const privateEntry = entry("private", {
      body: {
        client_id: "client-private",
        text: "hello",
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
          source_text_snapshot: "hello",
          source_media_kind: null,
          source_view_once: false,
          source_deleted: false,
        },
      },
    });
    const sent = outboxSendBody(privateEntry);
    expect(sent.private_reply_message_id).toBe("group-msg-1");
    expect(sent).not.toHaveProperty("private_reply_snapshot");
    expect(sent.text).toBe("hello");
    expect(sent.client_id).toBe("client-private");
  });

  it("dedupes by client_id without adding a second entry", () => {
    const first = enqueueOutboxEntry(
      [],
      {
        user_id: "u1",
        chat_id: "c1",
        body: { client_id: "same", text: "one" },
      },
      { idFactory: () => "entry-1" },
    );
    const again = enqueueOutboxEntry(
      first.entries,
      {
        user_id: "u1",
        chat_id: "c1",
        body: { client_id: "same", text: "one" },
      },
      { idFactory: () => "entry-2" },
    );
    expect(again.duplicate).toBe("client_id");
    expect(again.entries).toHaveLength(1);
    expect(again.entry?.id).toBe("entry-1");
  });

  it("dedupes duplicate media against existing outgoing messages", () => {
    const message = {
      id: "local:1",
      chat_id: "c1",
      direction: "outgoing",
      status: "pending",
      pending_media_id: "media-1",
      text: "cap",
      client_id: "other",
      media: null,
    } as unknown as BetaMessage;
    const result = enqueueOutboxEntry(
      [],
      {
        user_id: "u1",
        chat_id: "c1",
        body: { client_id: "new", text: "cap" },
        media: [
          {
            file_name: "a.jpg",
            mime: "image/jpeg",
            local_uri: "file:///a.jpg",
            kind: "image",
            uploaded_media_id: "media-1",
          },
        ],
      },
      { messages: [message], idFactory: () => "entry-1" },
    );
    expect(result.duplicate).toBe("message");
    expect(result.duplicateMessage).toBe(message);
    expect(result.entry).toBeNull();
  });

  it("keeps global creation order and FIFO per chat", () => {
    const entries = [
      entry("late", { chat_id: "c1", created_at: 300 }),
      entry("other", { chat_id: "c2", created_at: 200 }),
      entry("early", { chat_id: "c1", created_at: 100 }),
    ];
    expect(orderOutboxEntries(entries).map((item) => item.id)).toEqual([
      "early",
      "other",
      "late",
    ]);
    expect(selectNextOutboxEntry(entries, 1_000)?.id).toBe("early");
  });

  it("holds later messages behind a photo that is still uploading", () => {
    const uploading = entry("photo", { chat_id: "c1", status: "uploading" });
    expect(outboxHoldsChat([uploading], "c1")).toBe(true);
    expect(outboxHoldsChat([uploading], "c2")).toBe(false);
    // A failed photo waits for the person and must not hold back new texts.
    const failed = entry("photo", { chat_id: "c1", status: "failed" });
    expect(outboxHoldsChat([failed], "c1")).toBe(false);
    expect(outboxHoldsChat([], "c1")).toBe(false);
    // What is queued behind the failed one is still on its way, though.
    const behind = entry("next", { chat_id: "c1", created_at: 200 });
    expect(outboxHoldsChat([failed, behind], "c1")).toBe(true);
  });

  it("skips backed-off entries while preserving per-chat FIFO", () => {
    const entries = [
      entry("a1", {
        chat_id: "c1",
        created_at: 100,
        next_attempt_at: 5_000,
      }),
      entry("a2", { chat_id: "c1", created_at: 200 }),
      entry("b1", { chat_id: "c2", created_at: 150 }),
    ];
    expect(selectNextOutboxEntry(entries, 1_000)?.id).toBe("b1");
    expect(selectNextOutboxEntry(entries, 1_000, { ignoreBackoff: true })?.id).toBe(
      "a1",
    );
    expect(selectNextOutboxEntry(entries, 5_000)?.id).toBe("a1");
    // b1 (another chat) is ready now, so the earliest wake is now.
    expect(nextOutboxWakeAt(entries, 1_000)).toBe(1_000);
    // While c1's head is backed off, its newer entry must not pull the wake
    // earlier than the head's stamp.
    expect(
      nextOutboxWakeAt([entries[0]!, entries[1]!], 1_000),
    ).toBe(5_000);
    expect(nextOutboxWakeAt([entries[1]!], 1_000)).toBe(1_000);
    expect(nextOutboxWakeAt([entry("x", { status: "failed" })], 1_000)).toBeNull();
  });

  it("lets the runner pass over a permanently failed entry", () => {
    const entries = [
      entry("refused", { status: "failed", created_at: 100 }),
      entry("next", { created_at: 200 }),
    ];
    const skip = { skipFailed: true };
    expect(selectNextOutboxEntry(entries, 1_000, skip)?.id).toBe("next");
    expect(nextOutboxWakeAt(entries, 1_000, skip)).toBe(1_000);
    // Only failed ones: a paused head still keeps its chat in order.
    const paused = [entry("p", { status: "paused_locked" }), entries[1]!];
    expect(selectNextOutboxEntry(paused, 1_000, skip)).toBeNull();
  });

  it("does not select paused, failed, sending or sent entries", () => {
    const entries = [
      entry("a", { chat_id: "c1", status: "paused_locked" }),
      entry("b", { chat_id: "c2", status: "failed" }),
      entry("c", { chat_id: "c3", status: "sending" }),
      entry("d", { chat_id: "c4", status: "uploading" }),
      entry("e", { chat_id: "c5", status: "sent" }),
      entry("f", { chat_id: "c6", status: "queued", created_at: 200 }),
    ];
    expect(selectNextOutboxEntry(entries, 1_000)?.id).toBe("f");
  });

  it("enforces strict per-chat FIFO: failed/paused heads block later same-chat rows", () => {
    const entries = [
      entry("paused-head", {
        chat_id: "c1",
        status: "paused_locked",
        created_at: 100,
      }),
      entry("behind-paused", {
        chat_id: "c1",
        status: "queued",
        created_at: 200,
      }),
      entry("failed-head", {
        chat_id: "c2",
        status: "failed",
        created_at: 110,
      }),
      entry("behind-failed", {
        chat_id: "c2",
        status: "queued",
        created_at: 210,
      }),
      entry("sending-head", {
        chat_id: "c3",
        status: "sending",
        created_at: 120,
      }),
      entry("behind-sending", {
        chat_id: "c3",
        status: "queued",
        created_at: 220,
      }),
      entry("other-chat", {
        chat_id: "c4",
        status: "queued",
        created_at: 300,
      }),
    ];
    expect(selectNextOutboxEntry(entries, 1_000)?.id).toBe("other-chat");
    // ignoreBackoff only skips a queued head's backoff; it never jumps a
    // failed/paused head in the same chat.
    expect(
      selectNextOutboxEntry(entries, 1_000, { ignoreBackoff: true })?.id,
    ).toBe("other-chat");
    expect(
      selectNextOutboxEntry(
        entries.filter((item) => item.id !== "other-chat"),
        1_000,
        { ignoreBackoff: true },
      ),
    ).toBeNull();
    expect(
      nextOutboxWakeAt(
        entries.filter((item) => item.id !== "other-chat"),
        1_000,
      ),
    ).toBeNull();
    // Retrying/backed-off head also blocks its chat while other chats proceed.
    const backedOff = [
      entry("head", {
        chat_id: "c1",
        status: "queued",
        created_at: 100,
        next_attempt_at: 5_000,
      }),
      entry("tail", { chat_id: "c1", status: "queued", created_at: 200 }),
      entry("other", { chat_id: "c2", status: "queued", created_at: 150 }),
    ];
    expect(selectNextOutboxEntry(backedOff, 1_000)?.id).toBe("other");
    expect(selectNextOutboxEntry(backedOff.slice(0, 2), 1_000)).toBeNull();
    expect(selectNextOutboxEntry(backedOff.slice(0, 2), 1_000, { ignoreBackoff: true })?.id).toBe("head");
  });
});

describe("state transitions", () => {
  it("resetStaleOutboxEntries returns uploading/sending to queued on boot", () => {
    const entries = [
      entry("a", { status: "uploading" }),
      entry("b", { status: "sending", next_attempt_at: 9_000 }),
      entry("c", { status: "failed" }),
      entry("d", { status: "paused_locked" }),
    ];
    const reset = resetStaleOutboxEntries(entries);
    expect(reset[0]).toMatchObject({ status: "queued" });
    expect(reset[1]).toMatchObject({ status: "queued" });
    expect(reset[1]?.next_attempt_at).toBeUndefined();
    expect(reset[2]?.status).toBe("failed");
    expect(reset[3]?.status).toBe("paused_locked");
    expect(resetStaleOutboxEntries(reset)).toBe(reset);
  });

  it("pauses on lock and resumes paused entries on unlock", () => {
    const paused = pauseOutboxEntries([
      entry("a", { status: "queued" }),
      entry("b", { status: "uploading" }),
      entry("c", { status: "sending" }),
      entry("d", { status: "failed" }),
      entry("e", { status: "paused_locked" }),
    ]);
    expect(paused.map((item) => item.status)).toEqual([
      "paused_locked",
      "paused_locked",
      "paused_locked",
      "failed",
      "paused_locked",
    ]);
    expect(paused.every((item) => item.next_attempt_at === undefined)).toBe(
      true,
    );
    const resumed = resumePausedOutboxEntries(paused);
    expect(resumed.map((item) => item.status)).toEqual([
      "queued",
      "queued",
      "queued",
      "failed",
      "queued",
    ]);
  });

  it("marks upload/send/sent/failed/paused and edits media ids", () => {
    let entries = [entry("a")];
    entries = markOutboxUploading(entries, "a");
    expect(entries[0]?.status).toBe("uploading");
    entries = markOutboxSending(entries, "a");
    expect(entries[0]?.status).toBe("sending");
    entries = markOutboxSent(entries, "a");
    expect(entries[0]?.status).toBe("sent");
    entries = markOutboxFailed([entry("b")], "b", {
      status: 413,
      code: "payload_too_large",
    });
    expect(entries[0]?.status).toBe("failed");
    expect(entries[0]?.last_error).toBeTruthy();
    entries = markOutboxPaused(entries, "b");
    expect(entries[0]?.status).toBe("paused_locked");
    entries = requeueFailedOutboxEntry([entry("c", { status: "failed", attempts: 4 })], "c");
    expect(entries[0]).toMatchObject({
      status: "queued",
      attempts: 0,
      last_error: undefined,
      next_attempt_at: undefined,
    });
    entries = updateOutboxMedia(
      [
        entry("d", {
          media: [
            {
              file_name: "a.jpg",
              mime: "image/jpeg",
              local_uri: "file:///a.jpg",
              kind: "image",
            },
          ],
        }),
      ],
      "d",
      0,
      { uploaded_media_id: "m9" },
    );
    expect(entries[0]?.media[0]?.uploaded_media_id).toBe("m9");
    expect(findOutboxEntryByClientId(entries, "client-d")?.id).toBe("d");
  });
});

describe("quota and counters", () => {
  it("rejects entries past max count and bytes", () => {
    const many = Array.from({ length: OUTBOX_MAX_ENTRIES }, (_, index) =>
      entry(`e${index}`),
    );
    expect(checkOutboxQuota(many, 1, 0)).toEqual({
      ok: false,
      reason: "entries",
    });
    expect(
      checkOutboxQuota(
        [entry("big", { media: [{ file_name: "a", mime: "", local_uri: "", kind: "video", size_bytes: OUTBOX_MAX_BYTES - 1 }] })],
        1,
        2,
      ),
    ).toEqual({ ok: false, reason: "bytes" });
    expect(checkOutboxQuota([], 1, 10)).toEqual({ ok: true });
    const quota = enqueueOutboxEntry(
      many,
      { user_id: "u1", chat_id: "c1", body: { client_id: "x", text: "x" } },
    );
    expect(quota.reason).toBe("entries");
    expect(quota.entry).toBeNull();
  });

  it("stays quiet online while messages are simply uploading or fresh", () => {
    const uploading = entry("a", { status: "uploading" });
    expect(outboxRetrying([uploading, entry("b")], 1_000)).toBe(0);
    expect(
      outboxRetrying([entry("a", { attempts: 1, created_at: 900 }), entry("b")], 1_000),
    ).toBe(0);
    expect(outboxRetrying([entry("a", { status: "failed", attempts: 2 })], 1_000)).toBe(1);
  });

  it("surfaces only stalled or failed sends for the online banner", () => {
    const now = 50_000;
    const fresh = entry("fresh", {
      status: "queued",
      created_at: now - 1_000,
    });
    const stalled = entry("stalled", {
      status: "queued",
      created_at: now - 20_000,
    });
    const failed = entry("failed", { status: "failed", created_at: now });
    expect(outboxAttention([fresh, entry("up", { status: "uploading", created_at: now - 60_000 })], now)).toEqual({
      pending: 2,
      stalled: 0,
      failed: 0,
      total: 0,
    });
    expect(outboxAttention([fresh, stalled, failed], now)).toEqual({
      pending: 2,
      stalled: 1,
      failed: 1,
      total: 2,
    });
    // A backoff after a recent attempt resets the stall clock.
    const retrying = entry("retrying", {
      status: "queued",
      created_at: now - 60_000,
      attempts: 1,
      next_attempt_at: now + 2_000,
    });
    expect(outboxAttention([retrying], now).stalled).toBe(0);
    expect(outboxNextAttentionAt([fresh], now)).toBe(fresh.created_at + 12_000);
    expect(outboxNextAttentionAt([stalled], now)).toBeNull();
  });

  it("derives pending/paused/failed counts for the banner", () => {
    const counts = outboxCounts([
      entry("a", { status: "queued" }),
      entry("b", { status: "uploading" }),
      entry("c", { status: "sending" }),
      entry("d", { status: "paused_locked" }),
      entry("e", { status: "failed" }),
      entry("f", { status: "sent" }),
    ]);
    expect(counts).toEqual({
      total: 6,
      queued: 1,
      uploading: 1,
      sending: 1,
      pending: 3,
      paused: 1,
      failed: 1,
      sent: 1,
    });
  });
});

describe("local media markers", () => {
  it("round-trips the local asset metadata for failed-bubble retries", () => {
    const marker = encodeOutboxLocalMediaMarker({
      uri: "cache://shot.png",
      name: "shot.png",
      mime: "image/png",
      kind: "image",
      viewOnce: true,
      width: 1200,
      height: 800,
      size: 321,
    });
    expect(isOutboxLocalMediaMarker(marker)).toBe(true);
    expect(decodeOutboxLocalMediaMarker(marker)).toEqual({
      uri: "cache://shot.png",
      name: "shot.png",
      mime: "image/png",
      kind: "image",
      viewOnce: true,
      width: 1200,
      height: 800,
      size: 321,
    });
    const voice = encodeOutboxLocalMediaMarker({
      uri: "cache://voice.m4a",
      name: "voice.m4a",
      mime: "audio/mp4",
      kind: "audio",
      voiceNote: true,
      durationMs: 4200,
    });
    expect(decodeOutboxLocalMediaMarker(voice)).toMatchObject({
      kind: "audio",
      voiceNote: true,
      durationMs: 4200,
    });
  });

  it("decodes the legacy local-media:<uri> marker using the fallback kind", () => {
    const decoded = decodeOutboxLocalMediaMarker(
      "local-media:cache:///shot.png",
      { kind: "video", viewOnce: true },
    );
    expect(decoded).toMatchObject({
      uri: "cache:///shot.png",
      name: "shot.png",
      mime: "image/png",
      kind: "video",
      viewOnce: true,
    });
    expect(isOutboxLocalMediaMarker("outbox:cid-1")).toBe(false);
    expect(decodeOutboxLocalMediaMarker(null)).toBeNull();
    expect(decodeOutboxLocalMediaMarker("local-media:{bad json")).toMatchObject({
      uri: "{bad json",
    });
  });
});

describe("server 201 failed rows", () => {
  it("treats pending WITH a remote_id as accepted, only empty/missing/uncertain as pending", () => {
    expect(isOutboxUncertainPending({ status: "pending" })).toBe(true);
    expect(isOutboxUncertainPending({ status: "pending", remote_id: null })).toBe(
      true,
    );
    expect(isOutboxUncertainPending({ status: "pending", remote_id: "  " })).toBe(
      true,
    );
    expect(
      isOutboxUncertainPending({ status: "pending", remote_id: "wa-remote-1" }),
    ).toBe(false);
    expect(
      isOutboxUncertainPending({
        status: "pending",
        remote_id: "wa-remote-1",
        raw_metadata: { dispatch_uncertain: true },
      }),
    ).toBe(true);
    expect(
      isOutboxUncertainPending({
        status: "pending",
        remote_id: "wa-remote-1",
        raw_metadata: {
          send_error: { dispatch_uncertain: true },
        } as unknown as BetaMessage["raw_metadata"],
      }),
    ).toBe(true);
    expect(isOutboxUncertainPending({ status: "sent" })).toBe(false);
    expect(isOutboxUncertainPending({ status: "delivered" })).toBe(false);
    expect(isOutboxUncertainPending({ status: "failed" })).toBe(false);
  });

  it("parses raw_metadata.send_error into a stable code and message", () => {
    expect(
      parseServerSendError({
        raw_metadata: {
          send_error: {
            code: "Bridge_Unavailable",
            message: "the bridge is down",
            at: "x",
          },
        },
      } as unknown as BetaMessage),
    ).toEqual({ code: "bridge_unavailable", message: "the bridge is down" });
    expect(
      parseServerSendError({
        raw_metadata: { send_error: { message: "  " } },
      } as unknown as BetaMessage),
    ).toEqual({ code: "send_failed", message: "send_failed" });
    expect(
      parseServerSendError({ raw_metadata: null } as unknown as BetaMessage),
    ).toBeNull();
  });
});
