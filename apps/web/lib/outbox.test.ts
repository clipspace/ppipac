import { describe, expect, it } from "vitest";
import type { MediaRef, Message } from "@ppipac/contracts";

import {
  attachOptimisticMedia,
  classifySendFailure,
  confirmedOutboxIds,
  createOutboxEntry,
  findOutboxEntry,
  isOutboxQueuedMessage,
  isRetryableFailure,
  markOptimisticQueued,
  markOutboxFailed,
  markOutboxPaused,
  markOutboxRetry,
  markOutboxSending,
  mergeOutboxMessages,
  nextOutboxEntry,
  nextOutboxRetryAt,
  optimisticMessageFromEntry,
  outboxBackoffMs,
  outboxCounts,
  parseOutboxEntries,
  recoverOutboxEntries,
  removeOutboxEntry,
  retryOutboxEntry,
  sendFailureCode,
  serializeOutboxEntries,
  updateOutboxAfterUpload,
  upsertOutboxEntry,
  OUTBOX_MAX_BACKOFF_MS,
  type NewOutboxEntry,
  type OutboxEntry,
} from "./outbox";

const media: MediaRef = {
  id: "media-1",
  kind: "image",
  mime_type: "image/png",
  file_name: "photo.png",
  size_bytes: 42,
  width: 10,
  height: 10,
  duration_ms: null,
  thumbnail_available: false,
};

function input(overrides: Partial<NewOutboxEntry> = {}): NewOutboxEntry {
  return {
    client_id: "client-1",
    temporary_id: "local:temp-1",
    chat_id: "chat-1",
    body: { client_id: "client-1", text: "hello" },
    sender_id: "user-1",
    kind: "text",
    text: "hello",
    now: Date.parse("2026-12-27T10:00:00.000Z"),
    ...overrides,
  };
}

function entry(overrides: Partial<NewOutboxEntry> = {}): OutboxEntry {
  return createOutboxEntry(input(overrides));
}

describe("outbox entry creation", () => {
  it("generates timestamps once and preserves the full send body", () => {
    const created = entry({
      body: {
        client_id: "client-1",
        text: "caption",
        reply_to: "m-1",
        view_once: true,
        thread_id: "t-1",
        mentions: ["u-2"],
        mention_all: true,
        poll: {
          question: "Q?",
          options: ["A", "B"],
          multiple: true,
          anonymous: false,
        },
      },
    });
    expect(created.client_id).toBe("client-1");
    expect(created.body.client_id).toBe("client-1");
    expect(created.body.reply_to).toBe("m-1");
    expect(created.body.view_once).toBe(true);
    expect(created.body.thread_id).toBe("t-1");
    expect(created.body.mentions).toEqual(["u-2"]);
    expect(created.body.mention_all).toBe(true);
    expect(created.body.poll?.question).toBe("Q?");
    expect(created.status).toBe("queued");
    expect(created.attempts).toBe(0);
    expect(created.created_at).toBe("2026-12-27T10:00:00.000Z");
    expect(created.updated_at).toBe("2026-12-27T10:00:00.000Z");
    expect(created.paused).toBe(false);
  });
});

describe("outbox persistence parsing", () => {
  it("round-trips entries and forces body client_id to match", () => {
    const raw = entry({
      pending_file: {
        name: "a.png",
        mime_type: "image/png",
        kind: "image",
        view_once: false,
        size_bytes: 12,
      },
    });
    const parsed = parseOutboxEntries(serializeOutboxEntries([raw]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.client_id).toBe("client-1");
    expect(parsed[0]?.body.client_id).toBe("client-1");
    expect(parsed[0]?.pending_file?.name).toBe("a.png");
  });

  it("drops invalid rows and duplicate client ids", () => {
    const first = entry({ client_id: "c1", temporary_id: "local:1" });
    const duplicate = entry({ client_id: "c1", temporary_id: "local:2" });
    const raw = JSON.stringify([
      first,
      { nope: true },
      duplicate,
      { ...entry({ client_id: "c2", temporary_id: "local:3" }), body: null },
    ]);
    expect(parseOutboxEntries(raw).map((item) => item.temporary_id)).toEqual([
      "local:1",
    ]);
    expect(parseOutboxEntries("not json")).toEqual([]);
    expect(parseOutboxEntries(null)).toEqual([]);
  });

  it("recovers stale sending/paused rows for startup flush", () => {
    const sending = markOutboxSending([entry()], "client-1", 1_000)[0];
    const paused = markOutboxPaused([entry({ client_id: "c2", temporary_id: "local:2" })], "c2", "locked", 1_000)[0];
    const failed = markOutboxFailed([entry({ client_id: "c3", temporary_id: "local:3" })], "c3", "http_400", 1_000)[0];
    if (!sending || !paused || !failed) throw new Error("missing entries");
    const recovered = recoverOutboxEntries([sending, paused, failed], 5_000);
    expect(recovered.map((item) => item.status)).toEqual([
      "queued",
      "queued",
      "failed",
    ]);
    expect(recovered[0]?.paused).toBe(false);
    expect(recovered[1]?.paused).toBe(false);
    expect(recovered[0]?.updated_at).toBe("1970-01-01T00:00:05.000Z");
  });
});

describe("outbox ordering and backoff", () => {
  it("keeps FIFO order and skips future, failed, sending and paused rows", () => {
    const first = entry({ client_id: "c1", temporary_id: "local:1" });
    const second = entry({ client_id: "c2", temporary_id: "local:2" });
    const third = entry({ client_id: "c3", temporary_id: "local:3" });
    let entries = upsertOutboxEntry(upsertOutboxEntry(upsertOutboxEntry([], first), second), third);
    entries = markOutboxRetry(entries, "c1", "network_error", 10_000);
    expect(nextOutboxEntry(entries, 10_500)?.client_id).toBe("c2");
    expect(nextOutboxEntry(entries, 12_000)?.client_id).toBe("c1");

    entries = markOutboxRetry(entries, "c2", "network_error", 10_000);
    entries = markOutboxPaused(entries, "c3", "locked", 10_000);
    expect(nextOutboxEntry(entries, 10_500)).toBeNull();
    expect(nextOutboxEntry(entries, 30_000)?.client_id).toBe("c1");
    expect(nextOutboxRetryAt(entries)).toBe(11_000);
  });

  it("grows backoff exponentially and caps it", () => {
    expect(outboxBackoffMs(1)).toBe(1_000);
    expect(outboxBackoffMs(2)).toBe(2_000);
    expect(outboxBackoffMs(3)).toBe(4_000);
    expect(outboxBackoffMs(8)).toBe(OUTBOX_MAX_BACKOFF_MS);
    expect(outboxBackoffMs(50)).toBe(OUTBOX_MAX_BACKOFF_MS);
  });

  it("dedupes by client_id and removes by temporary or client id", () => {
    const first = entry();
    const replacement = entry({ text: "edited", body: { client_id: "client-1", text: "edited" } });
    const upserted = upsertOutboxEntry([first], replacement);
    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.text).toBe("edited");
    expect(findOutboxEntry(upserted, "local:temp-1")?.client_id).toBe("client-1");
    expect(removeOutboxEntry(upserted, "client-1")).toEqual([]);
  });
});

describe("failure classification", () => {
  it("classifies network, transient, auth, locked and permanent failures", () => {
    expect(classifySendFailure({ status: 0, code: "server_unreachable" })).toBe("network");
    expect(classifySendFailure({ name: "TypeError", message: "Failed to fetch" })).toBe("network");
    expect(classifySendFailure(new Error("socket"), { online: false })).toBe("network");
    expect(classifySendFailure({ status: 429, code: "rate_limited" })).toBe("transient");
    expect(classifySendFailure({ status: 502, code: "http_502" })).toBe("transient");
    expect(classifySendFailure({ status: 500, code: "internal_error" })).toBe("transient");
    expect(classifySendFailure({ status: 401, code: "unauthorized" })).toBe("auth");
    expect(classifySendFailure({ status: 423, code: "locked" })).toBe("locked");
    expect(classifySendFailure({ status: 400, code: "bad_request" })).toBe("permanent");
    expect(classifySendFailure({ status: 403, code: "forbidden" })).toBe("permanent");
    expect(classifySendFailure({ status: 413, code: "file_too_large" })).toBe("permanent");
    expect(isRetryableFailure("network")).toBe(true);
    expect(isRetryableFailure("transient")).toBe(true);
    expect(isRetryableFailure("permanent")).toBe(false);
  });

  it("extracts stable error codes", () => {
    expect(sendFailureCode({ status: 413, code: "file_too_large" })).toBe("file_too_large");
    expect(sendFailureCode({ status: 501, code: "" })).toBe("http_501");
    expect(sendFailureCode({ status: 0 })).toBe("network_error");
    expect(sendFailureCode(new TypeError("Failed to fetch"))).toBe("network_error");
  });
});

describe("outbox state transitions", () => {
  it("marks sending, schedules retry, pauses, fails and retries", () => {
    let entries = [entry()];
    entries = markOutboxSending(entries, "client-1", 1_000);
    expect(entries[0]?.status).toBe("sending");
    expect(entries[0]?.attempts).toBe(1);

    entries = markOutboxRetry(entries, "client-1", "network_error", 1_000);
    expect(entries[0]?.status).toBe("queued");
    expect(entries[0]?.next_attempt_at).toBe("1970-01-01T00:00:02.000Z");
    expect(nextOutboxEntry(entries, 1_500)).toBeNull();
    expect(nextOutboxEntry(entries, 2_000)?.client_id).toBe("client-1");

    entries = markOutboxPaused(entries, "client-1", "locked", 2_000);
    expect(entries[0]?.paused).toBe(true);
    expect(nextOutboxEntry(entries, 99_000)).toBeNull();

    entries = markOutboxFailed(entries, "client-1", "http_400", 2_000);
    expect(entries[0]?.status).toBe("failed");
    expect(outboxCounts(entries)).toEqual({ queued: 0, sending: 0, failed: 1 });

    entries = retryOutboxEntry(entries, "client-1", 3_000);
    expect(entries[0]?.status).toBe("queued");
    expect(entries[0]?.attempts).toBe(0);
    expect(entries[0]?.paused).toBe(false);
    expect(entries[0]?.last_error).toBeNull();
    expect(nextOutboxEntry(entries, 3_000)?.client_id).toBe("client-1");
  });

  it("stores uploaded media ids and clears the pending file", () => {
    const pending = entry({
      pending_file: {
        name: "photo.png",
        mime_type: "image/png",
        kind: "image",
        view_once: false,
        size_bytes: 42,
      },
    });
    const updated = updateOutboxAfterUpload([pending], "client-1", media, 5_000);
    expect(updated[0]?.pending_file).toBeNull();
    expect(updated[0]?.media?.id).toBe("media-1");
    expect(updated[0]?.body.media_ids).toEqual(["media-1"]);
  });
});

describe("optimistic row reconciliation", () => {
  it("rebuilds queued and failed optimistic messages from persisted entries", () => {
    const base = entry({
      thread_id: "t-1",
      reply_to: "m-1",
      view_once: true,
      mentions: ["u-2"],
      mention_all: true,
      source: "whatsapp",
      account_id: "acct-1",
    });
    const queued = optimisticMessageFromEntry(base, "user-1");
    expect(queued.status).toBe("pending");
    expect(isOutboxQueuedMessage(queued)).toBe(true);
    expect(queued.thread_id).toBe("t-1");
    expect(queued.reply_to).toBe("m-1");
    expect(queued.view_once).toBe(true);
    expect(queued.pending_mentions).toEqual(["u-2"]);
    expect(queued.pending_mention_all).toBe(true);

    const failedEntry = markOutboxFailed([base], "client-1", "http_400", 1_000)[0];
    if (!failedEntry) throw new Error("missing failed entry");
    const failed = optimisticMessageFromEntry(failedEntry, "user-1");
    expect(failed.status).toBe("failed");
    expect(
      (failed.raw_metadata as { send_error?: { code?: string } }).send_error?.code,
    ).toBe("http_400");
  });

  it("merges missing rows without duplicating by id or client_id", () => {
    const base = entry();
    const incoming = optimisticMessageFromEntry(base, "user-1") as Message;
    const first = mergeOutboxMessages([], [base], "user-1");
    expect(first).toHaveLength(1);
    expect(mergeOutboxMessages(first, [base], "user-1")).toBe(first);
    expect(mergeOutboxMessages([incoming], [base], "user-1")).toHaveLength(1);

    const confirmed = {
      ...incoming,
      id: "server-1",
      status: "sent" as const,
    };
    expect(confirmedOutboxIds([confirmed], [base])).toEqual(["client-1"]);
    expect(confirmedOutboxIds([incoming], [base])).toEqual([]);
  });

  it("marks rows queued and attaches uploaded media", () => {
    const base = entry();
    const row = optimisticMessageFromEntry(base, "user-1") as Message;
    const queued = markOptimisticQueued(
      [{ ...row, raw_metadata: null }],
      row.id,
      "network_error",
      4_000,
    );
    expect(isOutboxQueuedMessage(queued[0]!)).toBe(true);
    const withMedia = attachOptimisticMedia(queued, row.id, media);
    expect(withMedia[0]?.media?.id).toBe("media-1");
    expect(withMedia[0]?.kind).toBe("image");
  });
});
