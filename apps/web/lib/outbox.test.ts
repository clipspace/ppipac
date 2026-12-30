import { describe, expect, it } from "vitest";
import type { MediaRef, Message } from "@ppipac/contracts";

import {
  acceptedServerRow,
  attachOptimisticMedia,
  classifySendFailure,
  clearOutboxBackoff,
  confirmedOutboxIds,
  createOutboxEntry,
  decideServerFailedMessage,
  decideServerSendResponse,
  findOutboxEntry,
  finishOutboxFlush,
  isOutboxMessageStalled,
  isOutboxPausedMessage,
  isOutboxQueuedMessage,
  isRetryableFailure,
  isServerMessageConfirmed,
  isUncertainServerPending,
  markOptimisticPaused,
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
  outboxBannerVisible,
  outboxCounts,
  outboxFailureDisposition,
  outboxWaitReason,
  parseOutboxEntries,
  parseServerSendError,
  recoverOutboxEntries,
  rekeyOutboxEntry,
  removeOutboxEntry,
  requestOutboxFlush,
  requeueServerFailedOutbox,
  resumePausedOutboxEntries,
  retryOutboxEntry,
  sendFailureCode,
  serializeOutboxEntries,
  serverFailedAutoRequeueCode,
  serverMessageRemoteId,
  stalledOutboxCount,
  updateOutboxAfterUpload,
  upsertOutboxEntry,
  OUTBOX_MAX_BACKOFF_MS,
  OUTBOX_MAX_UNKNOWN_ATTEMPTS,
  OUTBOX_STALLED_MS,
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
  it("keeps strict FIFO per chat without overtaking a retrying head", () => {
    const first = entry({ client_id: "c1", temporary_id: "local:1", chat_id: "chat-1" });
    const second = entry({ client_id: "c2", temporary_id: "local:2", chat_id: "chat-1" });
    const parseTime = Date.parse("2026-12-27T10:00:00.000Z");
    let entries = upsertOutboxEntry(upsertOutboxEntry([], first), second);
    entries = markOutboxRetry(entries, "c1", "network_error", parseTime);
    // c2 is ready, but c1 is still the head of chat-1 and backing off.
    expect(nextOutboxEntry(entries, parseTime + 500)).toBeNull();
    expect(nextOutboxRetryAt(entries)).toBe(parseTime + 1_000);
    expect(nextOutboxEntry(entries, parseTime + 1_000)?.client_id).toBe("c1");

    // Another chat's ready head may proceed while chat-1 waits.
    const other = entry({ client_id: "c3", temporary_id: "local:3", chat_id: "chat-2" });
    const cross = upsertOutboxEntry(entries, other);
    expect(nextOutboxEntry(cross, parseTime + 500)?.client_id).toBe("c3");
  });

  it("failed and paused chat heads block their chat while other chats proceed", () => {
    const failed = entry({ client_id: "c1", temporary_id: "local:1", chat_id: "chat-1" });
    const next = entry({ client_id: "c2", temporary_id: "local:2", chat_id: "chat-1" });
    let entries = upsertOutboxEntry(upsertOutboxEntry([], failed), next);
    entries = markOutboxFailed(entries, "c1", "http_400", 1_000);
    expect(nextOutboxEntry(entries, 2_000)).toBeNull();

    const other = entry({ client_id: "c4", temporary_id: "local:4", chat_id: "chat-2" });
    expect(nextOutboxEntry(upsertOutboxEntry(entries, other), 2_000)?.client_id).toBe("c4");

    // Retrying or deleting the failed head unblocks the chat.
    expect(
      nextOutboxEntry(retryOutboxEntry(entries, "c1", 2_000), 2_000)?.client_id,
    ).toBe("c1");
    expect(nextOutboxEntry(removeOutboxEntry(entries, "c1"), 2_000)?.client_id).toBe("c2");

    entries = markOutboxPaused(entries, "c2", "locked", 2_000);
    const behind = entry({ client_id: "c3", temporary_id: "local:3", chat_id: "chat-1" });
    const blocked = upsertOutboxEntry(removeOutboxEntry(entries, "c1"), behind);
    expect(nextOutboxEntry(blocked, 99_000)).toBeNull();
    expect(nextOutboxRetryAt(blocked)).toBeNull();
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
    expect(classifySendFailure({ code: "internal_error" })).toBe("transient");
    expect(classifySendFailure({ code: "server_error" })).toBe("transient");
    expect(classifySendFailure({ code: "bridge_config" })).toBe("permanent");
    expect(classifySendFailure({ code: "bridge_config", status: 502 })).toBe("permanent");
    expect(classifySendFailure({ status: 401, code: "unauthorized" })).toBe("auth");
    expect(classifySendFailure({ status: 423, code: "locked" })).toBe("locked");
    expect(classifySendFailure({ status: 400, code: "bad_request" })).toBe("permanent");
    expect(classifySendFailure({ status: 403, code: "forbidden" })).toBe("permanent");
    expect(classifySendFailure({ status: 413, code: "file_too_large" })).toBe("permanent");
    expect(classifySendFailure(new Error("totally unexpected"))).toBe("unknown");
    expect(
      classifySendFailure({
        name: "AbortError",
        message: "The operation was aborted.",
      }),
    ).toBe("network");
    expect(classifySendFailure({ code: "econnaborted" })).toBe("transient");
    expect(classifySendFailure({ status: 503, code: "unavailable" })).toBe(
      "transient",
    );
    expect(classifySendFailure({ status: 504, code: "gateway_timeout" })).toBe(
      "transient",
    );
    expect(sendFailureCode({ name: "AbortError", message: "aborted" })).toBe(
      "network_error",
    );
    expect(isRetryableFailure("network")).toBe(true);
    expect(isRetryableFailure("transient")).toBe(true);
    expect(isRetryableFailure("unknown")).toBe(true);
    expect(isRetryableFailure("permanent")).toBe(false);
  });

  it("bounds unknown failures and pauses auth or locked failures", () => {
    expect(outboxFailureDisposition("unknown", 1)).toBe("retry");
    expect(outboxFailureDisposition("unknown", OUTBOX_MAX_UNKNOWN_ATTEMPTS - 1)).toBe("retry");
    expect(outboxFailureDisposition("unknown", OUTBOX_MAX_UNKNOWN_ATTEMPTS)).toBe("fail");
    expect(outboxFailureDisposition("network", 99)).toBe("retry");
    expect(outboxFailureDisposition("permanent", 1)).toBe("fail");
    expect(outboxFailureDisposition("auth", 1)).toBe("pause");
    expect(outboxFailureDisposition("locked", 1)).toBe("pause");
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
    expect(outboxCounts(entries)).toEqual({ queued: 0, sending: 0, failed: 0, paused: 1 });
    expect(outboxCounts(resumePausedOutboxEntries(entries, 2_500))).toEqual({
      queued: 1,
      sending: 0,
      failed: 0,
      paused: 0,
    });
    expect(nextOutboxEntry(resumePausedOutboxEntries(entries, 2_500), 2_500)?.client_id).toBe(
      "client-1",
    );

    entries = markOutboxFailed(entries, "client-1", "http_400", 2_000);
    expect(entries[0]?.status).toBe("failed");
    expect(outboxCounts(entries)).toEqual({ queued: 0, sending: 0, failed: 1, paused: 0 });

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
    expect(isOutboxPausedMessage(queued)).toBe(false);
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

    const paused = markOptimisticPaused(queued, row.id, "locked", 5_000);
    expect(isOutboxPausedMessage(paused[0]!)).toBe(true);
    expect(isOutboxQueuedMessage(paused[0]!)).toBe(false);
    const pausedEntry = markOutboxPaused([base], "client-1", "locked", 5_000)[0]!;
    const hydratedPaused = optimisticMessageFromEntry(pausedEntry, "user-1");
    expect(isOutboxPausedMessage(hydratedPaused)).toBe(true);
    expect(isOutboxQueuedMessage(hydratedPaused)).toBe(false);
  });
});

describe("201 failed row decisions", () => {
  it("parses raw_metadata.send_error into a stable code and message", () => {
    expect(
      parseServerSendError({
        raw_metadata: {
          send_error: { code: "Bridge_Unavailable", message: "down", at: "x" },
        },
      } as never),
    ).toEqual({ code: "bridge_unavailable", message: "down" });
    expect(
      parseServerSendError({
        raw_metadata: { send_error: { message: " " } },
      } as never),
    ).toEqual({ code: "send_failed", message: "send_failed" });
    expect(parseServerSendError({ raw_metadata: null } as never)).toBeNull();
  });

  it("keeps retryable failed rows queued with the same client id", () => {
    for (const code of [
      "network_error",
      "bridge_unavailable",
      "not_connected",
      "timeout",
      "internal_error",
      "server_error",
    ]) {
      const decision = decideServerFailedMessage(
        { raw_metadata: { send_error: { code, message: "down", at: "x" } } },
        1,
      );
      expect(decision.action, code).toBe("retry");
      expect(decision.code).toBe(code);
    }
  });

  it("reconciles remote ids, pauses auth/locked and fails permanent", () => {
    expect(
      decideServerFailedMessage(
        {
          remote_id: "wa-remote-1",
          raw_metadata: {
            send_error: { code: "bridge_unavailable", message: "down", at: "x" },
          },
        },
        1,
      ).action,
    ).toBe("reconcile");
    expect(
      decideServerFailedMessage(
        { raw_metadata: { send_error: { code: "locked", message: "", at: "x" } } },
        1,
      ).action,
    ).toBe("pause");
    expect(
      decideServerFailedMessage(
        { raw_metadata: { send_error: { code: "unsupported_capability", message: "", at: "x" } } },
        1,
      ).action,
    ).toBe("fail");
    expect(
      decideServerFailedMessage(
        { raw_metadata: { send_error: { code: "file_too_large", message: "", at: "x" } } },
        1,
      ).action,
    ).toBe("fail");
    expect(
      decideServerFailedMessage(
        { raw_metadata: { send_error: { code: "bridge_config", message: "", at: "x" } } },
        1,
      ).action,
    ).toBe("fail");
  });

  it("bounds unknown 201 failed codes", () => {
    const message = { raw_metadata: { send_error: { code: "weird", message: "", at: "x" } } };
    expect(decideServerFailedMessage(message, 1).action).toBe("retry");
    expect(decideServerFailedMessage(message, 2).action).toBe("retry");
    expect(decideServerFailedMessage(message, 3).action).toBe("fail");
  });

  it("treats unconfirmed failed rows as retryable", () => {
    const decision = decideServerFailedMessage(
      {
        raw_metadata: {
          send_error: {
            code: "unconfirmed",
            message: "no send response from the bridge",
            at: "x",
          },
        },
      },
      1,
    );
    expect(decision).toMatchObject({ action: "retry", code: "unconfirmed" });
  });
});

describe("uncertain pending 201 rows and reconcile", () => {
  it("keeps pending rows without a remote id uncertain, not confirmed", () => {
    const pending = {
      status: "pending" as const,
      raw_metadata: null,
    };
    expect(serverMessageRemoteId(pending)).toBeNull();
    expect(isServerMessageConfirmed(pending)).toBe(false);
    expect(isUncertainServerPending(pending)).toBe(true);
    expect(decideServerSendResponse(pending, 1)).toMatchObject({
      action: "uncertain",
      code: "unconfirmed",
    });

    const topLevelRemote = { ...pending, remote_id: "wa-remote-1" };
    expect(serverMessageRemoteId(topLevelRemote)).toBe("wa-remote-1");
    expect(isServerMessageConfirmed(topLevelRemote)).toBe(true);
    expect(isUncertainServerPending(topLevelRemote)).toBe(false);
    expect(decideServerSendResponse(topLevelRemote, 1).action).toBe(
      "reconcile",
    );

    const rawRemote = {
      ...pending,
      raw_metadata: { remote_id: "wa-remote-2" },
    };
    expect(isServerMessageConfirmed(rawRemote)).toBe(true);
    expect(decideServerSendResponse(rawRemote, 1).action).toBe("reconcile");
    expect(
      decideServerSendResponse({ status: "sent", raw_metadata: null }, 1)
        .action,
    ).toBe("reconcile");
  });

  it("removes the outbox entry only after a settled server row", () => {
    const queued = entry({ client_id: "c1", temporary_id: "local:1" });
    const row = optimisticMessageFromEntry(queued, "user-1") as Message;
    const pendingServer = {
      ...row,
      id: "server-pending",
      status: "pending" as const,
      raw_metadata: null,
    };
    expect(confirmedOutboxIds([pendingServer], [queued])).toEqual([]);
    const dispatched = {
      ...pendingServer,
      remote_id: "wa-1",
    } as unknown as Message;
    expect(confirmedOutboxIds([dispatched], [queued])).toEqual(["c1"]);
    const sent = { ...pendingServer, status: "sent" as const };
    expect(confirmedOutboxIds([sent], [queued])).toEqual(["c1"]);
  });

  it("renders an uncertain retry as subtle queued copy only once stalled", () => {
    const base = entry();
    const [retry] = markOutboxRetry([base], "client-1", "unconfirmed", 2_000);
    const row = optimisticMessageFromEntry(retry!, "user-1") as Message;
    expect(isOutboxQueuedMessage(row)).toBe(true);
    expect(outboxWaitReason(row, true, 3_000)).toBeNull();
    expect(isOutboxMessageStalled(row, 3_000)).toBe(false);
    expect(outboxWaitReason(row, true, 2_000 + OUTBOX_STALLED_MS)).toBe(
      "retry",
    );
    expect(isOutboxMessageStalled(row, 2_000 + OUTBOX_STALLED_MS)).toBe(true);
    expect(
      (row.raw_metadata as { outbox?: { error?: string } }).outbox?.error,
    ).toBe("unconfirmed");
  });

  it("presents a pending row with a bridge remote id as sent", () => {
    const pending = {
      status: "pending" as const,
      raw_metadata: null,
      remote_id: "wa-remote-1",
    };
    expect(acceptedServerRow(pending)).toMatchObject({ status: "sent" });
    expect(
      acceptedServerRow({
        ...pending,
        remote_id: null,
        raw_metadata: { remote_id: "wa-remote-2" },
      }),
    ).toMatchObject({ status: "sent" });
    expect(acceptedServerRow({ ...pending, remote_id: null }).status).toBe(
      "pending",
    );
    expect(
      acceptedServerRow({
        status: "failed" as const,
        raw_metadata: null,
        remote_id: "wa-remote-1",
      }).status,
    ).toBe("failed");
  });
});

describe("outbox backoff and quiet UI", () => {
  it("ignores queued backoff on reconnect/unlock/foreground", () => {
    const base = markOutboxRetry([entry()], "client-1", "network_error", 2_000);
    expect(nextOutboxEntry(base, 2_500)).toBeNull();
    const cleared = clearOutboxBackoff(base, 2_500);
    expect(cleared[0]?.next_attempt_at).toBeNull();
    expect(nextOutboxEntry(cleared, 2_500)?.client_id).toBe("client-1");
    expect(nextOutboxRetryAt(cleared)).toBeNull();

    const paused = markOutboxPaused([entry()], "client-1", "locked", 2_000);
    expect(clearOutboxBackoff(paused, 2_500)[0]?.paused).toBe(true);
  });

  it("counts stalled queued entries and keeps the online banner quiet", () => {
    const created = entry();
    const now = Date.parse(created.created_at);
    expect(stalledOutboxCount([created], now + 1_000)).toBe(0);
    expect(stalledOutboxCount([created], now + OUTBOX_STALLED_MS)).toBe(1);
    expect(
      outboxBannerVisible(
        { queued: 1, paused: 0, failed: 0, stalled: 0 },
        true,
      ),
    ).toBe(false);
    expect(
      outboxBannerVisible(
        { queued: 1, paused: 0, failed: 0, stalled: 1 },
        true,
      ),
    ).toBe(true);
    expect(
      outboxBannerVisible(
        { queued: 1, paused: 0, failed: 0, stalled: 0 },
        false,
      ),
    ).toBe(true);
    expect(
      outboxBannerVisible(
        { queued: 0, paused: 1, failed: 0, stalled: 0 },
        true,
      ),
    ).toBe(true);
    expect(
      outboxBannerVisible(
        { queued: 0, paused: 0, failed: 1, stalled: 0 },
        true,
      ),
    ).toBe(true);
  });

  it("settles an accepted send with no retry scheduled", () => {
    const queued = entry();
    const accepted = acceptedServerRow({
      status: "pending" as const,
      raw_metadata: null,
      remote_id: "wa-remote-1",
    });
    expect(accepted.status).toBe("sent");
    const remaining = removeOutboxEntry([queued], "client-1");
    expect(remaining).toEqual([]);
    expect(nextOutboxEntry(remaining, Date.now())).toBeNull();
    expect(nextOutboxRetryAt(remaining)).toBeNull();
  });
});

describe("auto-requeueing server failed rows", () => {
  function failedServerRow(
    overrides: Partial<Message> & { remote_id?: string | null } = {},
  ): Message {
    const base = entry();
    const row = optimisticMessageFromEntry(base, "user-1") as Message;
    return {
      ...row,
      id: "server-failed-1",
      status: "failed",
      raw_metadata: {
        send_error: {
          code: "unconfirmed",
          message: "no send response from the bridge",
          at: "2026-12-27T10:00:00.000Z",
        },
      },
      ...overrides,
    };
  }

  it("requeues an unconfirmed failed row under the same client_id", () => {
    const row = failedServerRow();
    expect(serverFailedAutoRequeueCode(row)).toBe("unconfirmed");
    const result = requeueServerFailedOutbox([row], [], {
      senderId: "user-1",
      nowMs: 5_000,
    });
    expect(result.changed).toBe(true);
    expect(result.requeued).toHaveLength(1);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      client_id: "client-1",
      temporary_id: "server-failed-1",
      chat_id: "chat-1",
      status: "queued",
      last_error: "unconfirmed",
      body: { client_id: "client-1", text: "hello" },
    });
  });

  it("requeues an existing failed entry and leaves queued entries alone", () => {
    const row = failedServerRow();
    const failedEntry = markOutboxFailed([entry()], "client-1", "send_failed", 1_000);
    const result = requeueServerFailedOutbox([row], failedEntry, {
      senderId: "user-1",
      nowMs: 5_000,
    });
    expect(result.changed).toBe(true);
    expect(result.entries[0]).toMatchObject({
      client_id: "client-1",
      status: "queued",
      last_error: "unconfirmed",
    });

    const alreadyQueued = [entry({ next_attempt_at: "2026-12-27T10:00:05.000Z" })];
    const kept = requeueServerFailedOutbox([row], alreadyQueued, {
      senderId: "user-1",
      nowMs: 5_000,
    });
    expect(kept.changed).toBe(false);
    expect(kept.entries).toEqual(alreadyQueued);
    expect(kept.requeued).toHaveLength(1);
  });

  it("ignores permanent, dispatched and special rows", () => {
    const permanent = failedServerRow({
      raw_metadata: {
        send_error: { code: "http_400", message: "bad", at: "x" },
      },
    });
    const dispatched = {
      ...failedServerRow(),
      remote_id: "wa-remote-1",
    } as Message;
    const reserved = failedServerRow({ client_id: "caption:1" });
    const locked = failedServerRow({
      raw_metadata: {
        send_error: { code: "locked", message: "locked", at: "x" },
      },
    });
    for (const row of [permanent, dispatched, reserved, locked]) {
      expect(serverFailedAutoRequeueCode(row)).toBeNull();
    }
    expect(
      requeueServerFailedOutbox(
        [permanent, dispatched, reserved, locked],
        [],
        { senderId: "user-1" },
      ).changed,
    ).toBe(false);
  });
});

describe("outbox flush gate", () => {
  it("queues a resume request raised while a flush is in flight", () => {
    const first = requestOutboxFlush({ flushing: false, resumePending: false });
    expect(first.start).toBe(true);
    expect(first.gate).toEqual({ flushing: true, resumePending: false });

    const during = requestOutboxFlush(first.gate, { resumePaused: true });
    expect(during.start).toBe(false);
    expect(during.gate).toEqual({ flushing: true, resumePending: true });

    const done = finishOutboxFlush(during.gate);
    expect(done.rerun).toBe(true);
    expect(done.gate).toEqual({ flushing: false, resumePending: false });
    expect(finishOutboxFlush(done.gate).rerun).toBe(false);

    const ignored = requestOutboxFlush(first.gate, { ignoreBackoff: true });
    expect(ignored.start).toBe(false);
    expect(ignored.gate.resumePending).toBe(true);
  });
});

describe("confirmed outbox ids with 201 failed rows", () => {
  it("keeps queued and failed entries alive beside a failed server row", () => {
    const queued = entry({ client_id: "c1", temporary_id: "local:1" });
    const failedServer = {
      ...(optimisticMessageFromEntry(queued, "user-1") as Message),
      id: "server-failed",
      status: "failed" as const,
    };
    expect(confirmedOutboxIds([failedServer], [queued])).toEqual([]);
    const failedEntry = markOutboxFailed([queued], "c1", "http_400", 1_000)[0]!;
    expect(confirmedOutboxIds([failedServer], [failedEntry])).toEqual([]);
    const sentServer = { ...failedServer, id: "server-sent", status: "sent" as const };
    expect(confirmedOutboxIds([sentServer], [queued])).toEqual(["c1"]);
    expect(confirmedOutboxIds([sentServer], [failedEntry])).toEqual(["c1"]);
  });

  it("rekeys an entry from the temp id to the reconciled server row id", () => {
    const temp = entry({ client_id: "c1", temporary_id: "local:1" });
    const rekeyed = rekeyOutboxEntry([temp], "c1", "server-x")[0]!;
    expect(rekeyed.temporary_id).toBe("server-x");
    expect(findOutboxEntry([rekeyed], "server-x")?.client_id).toBe("c1");
    expect(findOutboxEntry([rekeyed], "local:1")).toBeNull();
  });
});

describe("parity regression coverage", () => {
  it("classifies pending, 425 and session-lock failures like mobile", () => {
    expect(classifySendFailure({ code: "pending" })).toBe("transient");
    expect(classifySendFailure({ status: 425 })).toBe("transient");
    expect(classifySendFailure({ code: "session_locked" })).toBe("locked");
    expect(classifySendFailure({ code: "vault_locked" })).toBe("locked");
    expect(classifySendFailure({ code: "token_expired" })).toBe("locked");
    expect(classifySendFailure({ status: 403, code: "forbidden" })).toBe(
      "permanent",
    );
  });

  it("keeps a dispatch_uncertain pending row queued even with a remote id", () => {
    for (const message of [
      {
        status: "pending" as const,
        raw_metadata: null,
        remote_id: "wa-remote-1",
        dispatch_uncertain: true,
      },
      {
        status: "pending" as const,
        raw_metadata: { dispatch_uncertain: true } as unknown as Message["raw_metadata"],
        remote_id: "wa-remote-1",
      },
      {
        status: "pending" as const,
        raw_metadata: {
          send_error: {
            code: "unconfirmed",
            message: "x",
            at: "t",
            dispatch_uncertain: true,
          },
        } as unknown as Message["raw_metadata"],
        remote_id: "wa-remote-1",
      },
    ]) {
      expect(isUncertainServerPending(message)).toBe(true);
      expect(isServerMessageConfirmed(message)).toBe(false);
      expect(decideServerSendResponse(message, 1)).toMatchObject({
        action: "uncertain",
      });
      expect(acceptedServerRow(message).status).toBe("pending");
    }

    const queued = entry({ client_id: "c-uncertain", temporary_id: "local:u1" });
    const row = optimisticMessageFromEntry(queued, "user-1") as Message;
    const uncertainServer = {
      ...row,
      id: "server-uncertain",
      status: "pending" as const,
      remote_id: "wa-remote-1",
      dispatch_uncertain: true,
    };
    expect(confirmedOutboxIds([uncertainServer], [queued])).toEqual([]);

    const acceptedServer = {
      ...uncertainServer,
      dispatch_uncertain: false,
      raw_metadata: null,
    };
    expect(isServerMessageConfirmed(acceptedServer)).toBe(true);
    expect(confirmedOutboxIds([acceptedServer], [queued])).toEqual(["c-uncertain"]);
  });

  it("never surfaces a pending probe as verbose wait copy", () => {
    const queued = entry();
    const row = optimisticMessageFromEntry(queued, "user-1") as Message;
    const pending = markOptimisticQueued(
      [row],
      row.id,
      "pending",
      Date.parse("2026-12-27T10:00:02.000Z"),
    )[0]!;
    expect(outboxWaitReason(pending, true, Date.parse("2026-12-27T10:00:14.000Z")))
      .toBeNull();
    expect(outboxWaitReason(pending, false, Date.parse("2026-12-27T10:00:14.000Z")))
      .toBe("connection");
  });

  it("resets the stalled clock when an entry makes a retry transition", () => {
    const created = entry();
    const t0 = Date.parse(created.created_at);
    const retried = markOutboxRetry([created], "client-1", "network_error", t0 + 2_000);
    expect(stalledOutboxCount(retried, t0 + 12_000)).toBe(0);
    expect(stalledOutboxCount(retried, t0 + 14_000)).toBe(1);
    const row = optimisticMessageFromEntry(retried[0]!, "user-1") as Message;
    expect(isOutboxMessageStalled(row, t0 + 12_000)).toBe(false);
    expect(isOutboxMessageStalled(row, t0 + 14_000)).toBe(true);
  });

  it("leaves non-queued or already-cleared entries alone when clearing backoff", () => {
    const failed = markOutboxFailed([entry()], "client-1", "http_400", 2_000);
    expect(clearOutboxBackoff(failed, 3_000)).toBe(failed);
    const sending = markOutboxSending([entry()], "client-1", 2_000);
    expect(clearOutboxBackoff(sending, 3_000)).toBe(sending);
    const fresh = [entry({ next_attempt_at: null })];
    expect(clearOutboxBackoff(fresh, 3_000)).toBe(fresh);
    const paused = markOutboxPaused([entry()], "client-1", "locked", 2_000);
    expect(clearOutboxBackoff(paused, 3_000)).toBe(paused);
    const retried = markOutboxRetry([entry()], "client-1", "network_error", 2_000);
    const cleared = clearOutboxBackoff(retried, 3_000);
    expect(cleared).not.toBe(retried);
    expect(cleared[0]).toMatchObject({
      next_attempt_at: null,
      last_error: "network_error",
    });
    expect(nextOutboxEntry(cleared, 3_000)?.client_id).toBe("client-1");
  });
});
