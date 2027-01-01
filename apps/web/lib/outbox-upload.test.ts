import type { MediaRef } from "@ppipac/contracts";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import {
  createOutboxEntry,
  findOutboxEntry,
  markOutboxFailed,
  markOutboxRetry,
  markOutboxSending,
  nextOutboxEntry,
  optimisticMessageFromEntry,
  outboxWaitReason,
  recoverOutboxEntries,
  removeOutboxEntry,
  retryOutboxEntry,
  upsertOutboxEntry,
  waitingOutboxCount,
  type OutboxEntry,
} from "./outbox";
import { loadOutboxEntries, saveOutboxEntries } from "./outbox-store";
import {
  claimOutbox,
  discardOutboxEntries,
  ownsOutbox,
  uploadOutboxFile,
  UploadRegistry,
  uploadRetryNotice,
  waitForBlob,
  type OutboxUploadHost,
} from "./outbox-upload";

const media = { id: "media-1", kind: "image", mime_type: "image/png" } as MediaRef;
const TEST_OPTIONS = { key: new Uint8Array(32).fill(5) };

function photo(clientId = "p1", chatId = "chat-a"): OutboxEntry {
  return createOutboxEntry({
    client_id: clientId,
    temporary_id: `local:${clientId}`,
    chat_id: chatId,
    body: { client_id: clientId, text: "caption" },
    sender_id: "me",
    kind: "image",
    text: "caption",
    pending_file: {
      name: "a.png",
      mime_type: "image/png",
      kind: "image",
      view_once: false,
      size_bytes: 3,
    },
    now: 1_000,
  });
}

function text(clientId: string, chatId = "chat-a"): OutboxEntry {
  return createOutboxEntry({
    client_id: clientId,
    temporary_id: `local:${clientId}`,
    chat_id: chatId,
    body: { client_id: clientId, text: clientId },
    sender_id: "me",
    kind: "text",
    text: clientId,
    now: 1_000,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** One workspace over the queue, like the component wires it. */
function workspace(entries: OutboxEntry[], upload: OutboxUploadHost["upload"]) {
  const owner = {};
  claimOutbox(owner);
  const state = { entries };
  const host: OutboxUploadHost = {
    entries: () => state.entries,
    commit: (next) => {
      if (ownsOutbox(owner)) state.entries = next;
    },
    active: () => ownsOutbox(owner),
    loadBlob: async () => new Blob(["abc"], { type: "image/png" }),
    upload,
  };
  return { state, host };
}

const start = (entries: OutboxEntry[], id: string) =>
  markOutboxSending(entries, id, 1_000);

describe("sending while an attachment uploads", () => {
  it("sends the message with its caption once the upload finishes", async () => {
    const uploading = deferred<MediaRef>();
    const upload = vi.fn<OutboxUploadHost["upload"]>(() => uploading.promise);
    const { state, host } = workspace(start([photo()], "p1"), upload);
    const registry = new UploadRegistry();
    const done = uploadOutboxFile(host, "p1", registry);

    // Nothing may go out before the file is there. The next message of the
    // same chat waits for its turn, another chat does not.
    state.entries = upsertOutboxEntry(state.entries, text("later"));
    expect(nextOutboxEntry(state.entries, 9_000)).toBeNull();
    state.entries = upsertOutboxEntry(state.entries, text("other", "chat-b"));
    expect(nextOutboxEntry(state.entries, 9_000)?.client_id).toBe("other");
    state.entries = removeOutboxEntry(state.entries, "other");

    uploading.resolve(media);
    expect((await done).result).toBe("uploaded");
    const ready = nextOutboxEntry(state.entries);
    expect(ready).toMatchObject({
      client_id: "p1",
      chat_id: "chat-a",
      pending_file: null,
      attempts: 0,
      body: { client_id: "p1", text: "caption", media_ids: ["media-1"] },
    });
    expect(upload.mock.calls[0]?.[0]).toMatchObject({ name: "a.png", type: "image/png" });
  });

  it("uploads once however often it is asked to", async () => {
    const uploading = deferred<MediaRef>();
    const upload = vi.fn(() => uploading.promise);
    const { host } = workspace(start([photo()], "p1"), upload);
    const registry = new UploadRegistry();
    const both = [
      uploadOutboxFile(host, "p1", registry),
      uploadOutboxFile(host, "p1", registry),
    ];
    uploading.resolve(media);
    await Promise.all(both);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("reports progress only while the upload runs", async () => {
    const uploading = deferred<MediaRef>();
    let report: (percent: number) => void = () => {};
    const { host } = workspace(start([photo()], "p1"), (_file, options) => {
      report = options.onProgress;
      return uploading.promise;
    });
    const registry = new UploadRegistry();
    const heard = vi.fn();
    registry.subscribe(heard);
    const done = uploadOutboxFile(host, "p1", registry);
    await vi.waitFor(() => expect(registry.progress().get("p1")).toBe(0));
    await Promise.resolve();
    await vi.waitFor(() => {
      report(40);
      expect(registry.progress().get("p1")).toBe(40);
    });
    uploading.resolve(media);
    await done;
    report(90);
    expect(registry.progress().size).toBe(0);
    expect(heard).toHaveBeenCalled();
  });
});

describe("switching chats during an upload", () => {
  it("hands the upload over and keeps one message in its own chat", async () => {
    const uploading = deferred<MediaRef>();
    const upload = vi.fn(() => uploading.promise);
    const registry = new UploadRegistry();
    const first = workspace(start([photo()], "p1"), upload);
    const before = uploadOutboxFile(first.host, "p1", registry);

    // Opening chat-b mounts a new workspace, which loads the stored queue.
    const second = workspace(recoverOutboxEntries(first.state.entries), upload);
    const next = nextOutboxEntry(second.state.entries);
    expect(next?.client_id).toBe("p1");
    second.state.entries = start(second.state.entries, "p1");
    const after = uploadOutboxFile(second.host, "p1", registry);

    uploading.resolve(media);
    expect((await before).result).toBe("dropped");
    expect((await after).result).toBe("uploaded");
    expect(upload).toHaveBeenCalledTimes(1);
    // Only the new workspace has something to send.
    expect(nextOutboxEntry(first.state.entries)).toBeNull();
    expect(nextOutboxEntry(second.state.entries)).toMatchObject({
      client_id: "p1",
      chat_id: "chat-a",
    });
  });

  it("reuses an upload that finished before the new workspace asked", async () => {
    const upload = vi.fn(async () => media);
    const registry = new UploadRegistry();
    const first = workspace(start([photo()], "p1"), upload);
    const before = uploadOutboxFile(first.host, "p1", registry);
    const second = workspace(start(first.state.entries, "p1"), upload);
    expect((await before).result).toBe("dropped");
    expect((await uploadOutboxFile(second.host, "p1", registry)).result).toBe("uploaded");
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("carries on while no other workspace is open", async () => {
    // The settings page mounts none, so the last one stays the owner.
    const { state, host } = workspace(start([photo()], "p1"), async () => media);
    await uploadOutboxFile(host, "p1", new UploadRegistry());
    expect(nextOutboxEntry(state.entries)?.body.media_ids).toEqual(["media-1"]);
  });
});

describe("closing the page during an upload", () => {
  it("restores the message with its file, chat and client id", () => {
    saveOutboxEntries("me", start([photo()], "p1"), TEST_OPTIONS);
    const [restored] = recoverOutboxEntries(
      loadOutboxEntries("me", TEST_OPTIONS),
    );
    expect(restored).toMatchObject({
      client_id: "p1",
      chat_id: "chat-a",
      text: "caption",
      status: "queued",
      pending_file: { name: "a.png" },
    });
  });
});

describe("a failed upload", () => {
  it("keeps text and file, and retries as the same message", async () => {
    let fail = true;
    const upload = vi.fn(async () => {
      if (fail) throw new ApiError(413, "payload_too_large", "Too large");
      return media;
    });
    const { state, host } = workspace(start([photo()], "p1"), upload);
    const registry = new UploadRegistry();
    expect(await uploadOutboxFile(host, "p1", registry)).toMatchObject({
      result: "fail",
      code: "payload_too_large",
    });
    expect(findOutboxEntry(state.entries, "p1")).toMatchObject({
      status: "failed",
      text: "caption",
      pending_file: { name: "a.png" },
    });
    // Messages written after it are not stuck behind it.
    state.entries = upsertOutboxEntry(state.entries, text("later"));
    expect(nextOutboxEntry(state.entries)?.client_id).toBe("later");

    fail = false;
    state.entries = start(retryOutboxEntry(state.entries, "p1"), "p1");
    expect((await uploadOutboxFile(host, "p1", registry)).result).toBe("uploaded");
    expect(findOutboxEntry(state.entries, "p1")?.body).toMatchObject({
      client_id: "p1",
      media_ids: ["media-1"],
    });
  });

  it("retries a lost connection by itself and pauses for a sign-in", async () => {
    for (const [error, expected] of [
      [new ApiError(0, "server_unreachable", "x"), { status: "queued", paused: false }],
      [new ApiError(401, "unauthorized", "x"), { status: "queued", paused: true }],
    ] as const) {
      const { state, host } = workspace(start([photo()], "p1"), async () => {
        throw error;
      });
      await uploadOutboxFile(host, "p1", new UploadRegistry());
      expect(state.entries[0]).toMatchObject({
        ...expected,
        pending_file: { name: "a.png" },
      });
    }
  });

  it("says so when the browser no longer has the file", async () => {
    const { state, host } = workspace(start([photo()], "p1"), async () => media);
    host.loadBlob = async () => null;
    expect((await uploadOutboxFile(host, "p1", new UploadRegistry())).result).toBe("missing");
    expect(state.entries[0]?.last_error).toBe("media_missing");
  });
});

it("a message discarded during its upload is never sent", async () => {
  const uploading = deferred<MediaRef>();
  const { state, host } = workspace(start([photo()], "p1"), () => uploading.promise);
  const done = uploadOutboxFile(host, "p1", new UploadRegistry());
  state.entries = removeOutboxEntry(state.entries, "p1");
  uploading.resolve(media);
  expect((await done).result).toBe("dropped");
  expect(state.entries).toEqual([]);
});

describe("an attachment refused for good", () => {
  it("blocks neither messages nor attachments written after it", async () => {
    const upload = vi.fn(async (file: File) => {
      if (file.name === "a.png") throw new ApiError(413, "payload_too_large", "x");
      return media;
    });
    const second = photo("p2");
    second.pending_file = { ...second.pending_file!, name: "b.png" };
    const { state, host } = workspace([photo(), second, text("later")], upload);
    const registry = new UploadRegistry();
    state.entries = start(state.entries, "p1");
    expect((await uploadOutboxFile(host, "p1", registry)).result).toBe("fail");

    expect(nextOutboxEntry(state.entries)?.client_id).toBe("p2");
    state.entries = start(state.entries, "p2");
    expect((await uploadOutboxFile(host, "p2", registry)).result).toBe("uploaded");
    state.entries = removeOutboxEntry(state.entries, "p2");
    expect(nextOutboxEntry(state.entries)?.client_id).toBe("later");
  });

  it("does not block either when the send itself is refused", () => {
    const uploaded = { ...photo(), pending_file: null };
    uploaded.body = { ...uploaded.body, media_ids: ["media-1"] };
    const entries = markOutboxFailed([uploaded, text("later")], "p1", "unsupported_media");
    expect(nextOutboxEntry(entries)?.client_id).toBe("later");
  });

  it("discarding it removes only it and wakes the queue", () => {
    const { state, host } = workspace(
      markOutboxFailed([text("t1"), text("t2")], "t1", "rejected"),
      async () => media,
    );
    expect(nextOutboxEntry(state.entries)).toBeNull();
    const deleteBlob = vi.fn();
    const flush = vi.fn(() => nextOutboxEntry(state.entries)?.client_id);
    const discard = { ...host, deleteBlob, flush };
    expect(discardOutboxEntries(discard, { id: "server-row" })).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(discardOutboxEntries(discard, { id: "local:t1", client_id: "t1" })).toBe(true);
    expect(deleteBlob.mock.calls).toEqual([["t1"]]);
    expect(flush).toHaveReturnedWith("t2");
  });
});

describe("after a reload", () => {
  it("uploads and sends the queued attachment as the same message", async () => {
    saveOutboxEntries("me", start([photo()], "p1"), TEST_OPTIONS);
    const upload = vi.fn(async () => media);
    const { state, host } = workspace(
      recoverOutboxEntries(loadOutboxEntries("me", TEST_OPTIONS)),
      upload,
    );
    expect(nextOutboxEntry(state.entries)?.client_id).toBe("p1");
    state.entries = start(state.entries, "p1");
    await uploadOutboxFile(host, "p1", new UploadRegistry());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(state.entries).toHaveLength(1);
    expect(nextOutboxEntry(state.entries)).toMatchObject({
      chat_id: "chat-a",
      body: { client_id: "p1", text: "caption", media_ids: ["media-1"] },
    });
  });
});

it("a second attachment sent during an upload keeps its place and its file", async () => {
  const uploading = deferred<MediaRef>();
  const { state, host } = workspace(start([photo()], "p1"), () => uploading.promise);
  const done = uploadOutboxFile(host, "p1", new UploadRegistry());
  state.entries = upsertOutboxEntry(state.entries, photo("p2"));
  uploading.resolve(media);
  await done;
  expect(state.entries.map((entry) => entry.client_id)).toEqual(["p1", "p2"]);
  expect(nextOutboxEntry(state.entries)?.client_id).toBe("p1");
  expect(findOutboxEntry(state.entries, "p2")?.pending_file?.name).toBe("a.png");
});

describe("what a waiting message says", () => {
  const row = (entry: OutboxEntry) => optimisticMessageFromEntry(entry, "me");

  it("does not mention the connection for an upload while online", () => {
    const [uploading] = start([photo()], "p1");
    expect(outboxWaitReason(row(uploading!), true, 1_000)).toBeNull();
    // Rebuilt after a chat switch or reload, before its turn comes.
    expect(outboxWaitReason(row(photo()), true, 1_000)).toBeNull();
    expect(outboxWaitReason(row(photo()), false, 1_000)).toBe("connection");
    expect(outboxWaitReason(row(photo()), true, 1_000 + 12_000)).toBe("retry");
  });

  it("tells a lost connection from a server that has to be asked again", () => {
    const [lost] = markOutboxRetry([photo()], "p1", "server_unreachable", 2_000);
    const [busy] = markOutboxRetry([photo()], "p1", "rate_limited", 2_000);
    // Healthy online retries stay quiet until they are actually stalled.
    expect(outboxWaitReason(row(lost!), true, 3_000)).toBeNull();
    expect(outboxWaitReason(row(busy!), true, 3_000)).toBeNull();
    expect(outboxWaitReason(row(lost!), true, 2_000 + 12_000)).toBe(
      "connection",
    );
    expect(outboxWaitReason(row(busy!), true, 2_000 + 12_000)).toBe("retry");
    expect(uploadRetryNotice(new ApiError(503, "unavailable", "x"), true)).toBe("outbox.uploadRetry");
    expect(uploadRetryNotice(new ApiError(0, "server_unreachable", "x"), true)).toBe("outbox.noConnection");
  });

  it("does not count messages behind a running upload as stuck", () => {
    const entries = start([photo(), text("later")], "p1");
    expect(waitingOutboxCount(entries)).toBe(0);
    expect(waitingOutboxCount([...entries, text("other", "chat-b")])).toBe(1);
  });
});

describe("upload failure edge cases", () => {
  it("pauses an upload on a locked session and keeps the file", async () => {
    const { state, host } = workspace(start([photo()], "p1"), async () => {
      throw new ApiError(423, "locked", "vault locked");
    });
    const outcome = await uploadOutboxFile(host, "p1", new UploadRegistry());
    expect(outcome).toMatchObject({ result: "pause", code: "locked" });
    expect(state.entries[0]).toMatchObject({
      status: "queued",
      paused: true,
      last_error: "locked",
      pending_file: { name: "a.png" },
    });
    expect(nextOutboxEntry(state.entries, Date.now() + 60_000)).toBeNull();
  });

  it("backs off a transient upload failure without losing the entry", async () => {
    const { state, host } = workspace(start([photo()], "p1"), async () => {
      throw new ApiError(503, "http_503", "busy");
    });
    const before = Date.now();
    const outcome = await uploadOutboxFile(host, "p1", new UploadRegistry());
    expect(outcome).toMatchObject({ result: "retry", code: "http_503" });
    const entry = state.entries[0]!;
    expect(entry.status).toBe("queued");
    expect(entry.paused).toBe(false);
    expect(entry.attempts).toBe(1);
    expect(entry.pending_file?.name).toBe("a.png");
    const next = entry.next_attempt_at ? Date.parse(entry.next_attempt_at) : NaN;
    expect(next).toBeGreaterThanOrEqual(before + 500);
    expect(nextOutboxEntry(state.entries, before)).toBeNull();
  });

  it("drops the result when the entry was discarded while its upload failed", async () => {
    const failing = deferred<MediaRef>();
    const { state, host } = workspace(start([photo()], "p1"), () => failing.promise);
    const done = uploadOutboxFile(host, "p1", new UploadRegistry());
    state.entries = removeOutboxEntry(state.entries, "p1");
    failing.reject(new ApiError(503, "http_503", "busy"));
    expect((await done).result).toBe("dropped");
    expect(state.entries).toEqual([]);
  });

  it("can start the same upload again after a failure", async () => {
    let attempts = 0;
    const { state, host } = workspace(start([photo()], "p1"), async () => {
      attempts += 1;
      if (attempts === 1) throw new ApiError(0, "server_unreachable", "offline");
      return media;
    });
    const registry = new UploadRegistry();
    expect((await uploadOutboxFile(host, "p1", registry)).result).toBe("retry");
    state.entries = start(retryOutboxEntry(state.entries, "p1", 2_000), "p1");
    expect((await uploadOutboxFile(host, "p1", registry)).result).toBe("uploaded");
    expect(attempts).toBe(2);
    expect(state.entries[0]?.body.media_ids).toEqual(["media-1"]);
    expect(registry.progress().size).toBe(0);
  });

  it("a missing file fails only that attachment and lets the chat continue", async () => {
    const entries = start([photo("p1"), text("later")], "p1");
    const { state, host } = workspace(entries, async () => media);
    host.loadBlob = async () => null;
    expect((await uploadOutboxFile(host, "p1", new UploadRegistry())).result).toBe("missing");
    expect(state.entries[0]).toMatchObject({
      status: "failed",
      last_error: "media_missing",
    });
    expect(nextOutboxEntry(state.entries, 1_500)?.client_id).toBe("later");
  });

  it("waits for a blob another tab is still writing", async () => {
    let calls = 0;
    const blob = new Blob(["abc"]);
    const loaded = await waitForBlob(
      async () => {
        calls += 1;
        return calls >= 3 ? blob : null;
      },
      async () => {},
    );
    expect(loaded).toBe(blob);
    expect(calls).toBe(3);
    expect(await waitForBlob(async () => null, async () => {})).toBeNull();
  });

  it("classifies retry notices without leaking auth as offline", () => {
    expect(uploadRetryNotice(new ApiError(401, "unauthorized", "x"), true)).toBe(
      "outbox.uploadRetry",
    );
    expect(uploadRetryNotice(new ApiError(503, "http_503", "x"), false)).toBe(
      "outbox.noConnection",
    );
  });

  it("carries voice note metadata through the queued upload", async () => {
    const upload = vi.fn<OutboxUploadHost["upload"]>(async () => media);
    const entry = createOutboxEntry({
      client_id: "v1",
      temporary_id: "local:v1",
      chat_id: "chat-a",
      body: { client_id: "v1" },
      sender_id: "me",
      kind: "audio",
      pending_file: {
        name: "voice.webm",
        mime_type: "audio/webm",
        kind: "audio",
        view_once: false,
        size_bytes: 3,
        voice_note: true,
        duration_ms: 4200,
        waveform: [0, 50, 100],
      },
      now: 1_000,
    });
    const { host } = workspace(start([entry], "v1"), upload);
    expect((await uploadOutboxFile(host, "v1", new UploadRegistry())).result).toBe(
      "uploaded",
    );
    expect(upload.mock.calls[0]?.[1]).toMatchObject({
      kind: "audio",
      voiceNote: true,
      durationMs: 4200,
      waveform: [0, 50, 100],
    });
  });
});
