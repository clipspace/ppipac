import { describe, expect, it } from "vitest";

import { ApiError } from "@ppipac/client-core";

import {
  mergeMediaTranscription,
  messageTranscript,
  messageTranscriptionStatus,
  normalizeMessage,
  normalizeTranscriptResponse,
  normalizeTranscriptionStatus,
} from "./beta";
import {
  applyMessageToChats,
  dedupeMessages,
  insertMessage,
  type MessagePages,
} from "./message-cache";
import {
  TRANSCRIPTION_POLL_INTERVAL_MS,
  TRANSCRIPTION_POLL_TIMEOUT_MS,
  applyTranscriptionToMessage,
  canTranscribeMessage,
  shouldPollTranscription,
  transcriptionErrorMessageKey,
  transcriptionErrorKind,
  transcriptionResultErrorKind,
  transcriptionView,
} from "./transcription";
import type {
  BetaChat,
  BetaMessage,
  ChatRow,
  MessageTranscription,
  TranscriptionStatus,
} from "./types";

const audioBase = {
  id: "media-1",
  kind: "audio" as const,
  mime_type: "audio/mp4",
  file_name: "voice.m4a",
  size_bytes: 1234,
  width: null,
  height: null,
  duration_ms: 4200,
  thumbnail_available: false,
  waveform: [0, 50, 100],
};

function rawVoice(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "msg-1",
    chat_id: "chat-1",
    sender_id: "user-1",
    direction: "incoming",
    kind: "voice",
    status: "delivered",
    text: null,
    timestamp: "2026-12-30T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    media: { ...audioBase },
    ...overrides,
  };
}

function voice(overrides: Record<string, unknown> = {}): BetaMessage {
  const parsed = normalizeMessage(rawVoice(overrides));
  if (!parsed) throw new Error("invalid fixture");
  return parsed;
}

function pages(message: BetaMessage | null): MessagePages {
  return {
    pages: [
      {
        messages: message ? [message] : [],
        has_more: false,
        next_cursor: null,
      },
    ],
    pageParams: [null],
  } as MessagePages;
}

function only(data: MessagePages): BetaMessage {
  return data.pages[0]!.messages[0]!;
}

function result(
  overrides: Partial<MessageTranscription> = {},
): MessageTranscription {
  return {
    message_id: "msg-1",
    status: "ready",
    text: "hello from the voice note",
    language: "en",
    error: null,
    ...overrides,
  };
}

describe("media transcription normalization", () => {
  it("reads media.transcription and status, trimming and normalizing aliases", () => {
    const message = voice({
      media: {
        ...audioBase,
        transcription: "  hello there  ",
        transcription_status: "COMPLETED",
        transcription_language: " cs ",
      },
    });
    expect(message.media?.transcription).toBe("hello there");
    expect(message.media?.transcription_status).toBe("ready");
    expect(message.transcript).toBe("hello there");
    expect(message.transcript_language).toBe("cs");
    expect(messageTranscript(message)).toBe("hello there");
    expect(messageTranscriptionStatus(message)).toBe("ready");
    expect(message.media?.waveform).toEqual([0, 50, 100]);
  });

  it("keeps raw_metadata transcript as the legacy fallback", () => {
    const message = voice({
      raw_metadata: { transcript: "  legacy bridge transcript " },
    });
    expect(message.transcript).toBe("legacy bridge transcript");
    expect(messageTranscript(message)).toBe("legacy bridge transcript");
    expect(messageTranscriptionStatus(message)).toBe("ready");
    expect(message.media?.transcription).toBeUndefined();
  });

  it("prefers media transcription over a stale legacy raw_metadata transcript", () => {
    const message = voice({
      raw_metadata: { transcript: "old" },
      media: {
        ...audioBase,
        transcription: "new transcript",
        transcription_status: "ready",
      },
    });
    expect(messageTranscript(message)).toBe("new transcript");
    expect(message.transcript).toBe("new transcript");
  });

  it("maps all server status aliases and ignores unknown values", () => {
    expect(normalizeTranscriptionStatus("none")).toBe("none");
    expect(normalizeTranscriptionStatus("processing")).toBe("pending");
    expect(normalizeTranscriptionStatus("queued")).toBe("pending");
    expect(normalizeTranscriptionStatus("transcribing")).toBe("pending");
    expect(normalizeTranscriptionStatus("done")).toBe("ready");
    expect(normalizeTranscriptionStatus("completed")).toBe("ready");
    expect(normalizeTranscriptionStatus("error")).toBe("failed");
    expect(normalizeTranscriptionStatus("unsupported")).toBe("unavailable");
    expect(normalizeTranscriptionStatus("nonsense")).toBeNull();
    expect(normalizeTranscriptionStatus(null)).toBeNull();
  });

  it("derives ready when transcription text arrives without a status", () => {
    const message = voice({
      media: { ...audioBase, transcription: "just text" },
    });
    expect(message.media?.transcription_status).toBe("ready");
    expect(messageTranscriptionStatus(message)).toBe("ready");
  });

  it("keeps media without transcription fields unchanged", () => {
    const message = voice();
    expect("transcription" in (message.media ?? {})).toBe(false);
    expect("transcription_status" in (message.media ?? {})).toBe(false);
    expect(message.transcript).toBeNull();
    expect(messageTranscriptionStatus(message)).toBe("none");
  });
});

describe("response normalization", () => {
  it("parses ready, pending, failed, unavailable and none responses", () => {
    expect(
      normalizeTranscriptResponse({
        message_id: "msg-1",
        status: "ready",
        text: " hi ",
        language: "en",
      }),
    ).toEqual({
      message_id: "msg-1",
      status: "ready",
      text: "hi",
      language: "en",
      error: null,
    });
    expect(
      normalizeTranscriptResponse({ message_id: "msg-1", status: "pending" }),
    ).toEqual({
      message_id: "msg-1",
      status: "pending",
      text: null,
      language: null,
      error: null,
    });
    expect(
      normalizeTranscriptResponse({
        message_id: "msg-1",
        status: "failed",
        error: { code: "not_audio", message: "nope" },
      }),
    ).toMatchObject({ status: "failed", error: "not_audio" });
    expect(
      normalizeTranscriptResponse({ message_id: "msg-1", status: "unavailable" }),
    ).toMatchObject({ status: "unavailable" });
    expect(
      normalizeTranscriptResponse({ message_id: "msg-1", status: "none" }),
    ).toMatchObject({ status: "none" });
  });

  it("accepts wrapped envelopes and infers status from text/error", () => {
    expect(
      normalizeTranscriptResponse({ transcript: { status: "ready", text: "x" } }),
    ).toMatchObject({ status: "ready", text: "x" });
    expect(normalizeTranscriptResponse({ text: "only text" })).toMatchObject({
      status: "ready",
      text: "only text",
    });
    expect(normalizeTranscriptResponse({ error: "failed hard" })).toMatchObject({
      status: "failed",
      error: "failed hard",
    });
  });

  it("rejects malformed or unknown responses", () => {
    expect(normalizeTranscriptResponse(null)).toBeNull();
    expect(normalizeTranscriptResponse([])).toBeNull();
    expect(normalizeTranscriptResponse({})).toBeNull();
    expect(normalizeTranscriptResponse({ status: "mystery" })).toBeNull();
  });
});

describe("transcription cache merging", () => {
  it("merges a WS message.updated ready transcript into the cached row", () => {
    const pending = voice({
      media: { ...audioBase, transcription_status: "pending" },
    });
    const data = pages(pending);
    const updated = voice({
      media: {
        ...audioBase,
        transcription: "transcribed text",
        transcription_status: "ready",
      },
    });
    const next = insertMessage(data, updated);
    expect(only(next).media?.transcription).toBe("transcribed text");
    expect(only(next).media?.transcription_status).toBe("ready");
    expect(only(next).transcript).toBe("transcribed text");
    expect(only(next).edited_at).toBeNull();
  });

  it("preserves a ready transcript when a compact/pending echo omits it", () => {
    const ready = voice({
      media: {
        ...audioBase,
        transcription: "keep me",
        transcription_status: "ready",
      },
    });
    let next = pages(ready);
    const compact = voice();
    next = insertMessage(next, compact);
    expect(only(next).media?.transcription).toBe("keep me");
    expect(only(next).media?.transcription_status).toBe("ready");
    expect(only(next).transcript).toBe("keep me");

    const pending = voice({
      media: { ...audioBase, transcription_status: "pending" },
    });
    next = insertMessage(next, pending);
    expect(only(next).media?.transcription).toBe("keep me");
    expect(messageTranscript(only(next))).toBe("keep me");
    expect(messageTranscriptionStatus(only(next))).toBe("ready");
  });

  it("preserves a legacy raw_metadata transcript across a compact echo", () => {
    const legacy = voice({
      raw_metadata: { transcript: "legacy text" },
    });
    const next = insertMessage(pages(legacy), voice());
    expect(only(next).transcript).toBe("legacy text");
    expect(messageTranscript(only(next))).toBe("legacy text");
  });

  it("merges media transcription while collapsing duplicate rows", () => {
    const plain = voice({ id: "dup-1" });
    const transcribed = voice({
      id: "dup-1",
      media: {
        ...audioBase,
        transcription: "merged transcript",
        transcription_status: "ready",
      },
    });
    const merged = dedupeMessages([plain, transcribed]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.media?.transcription).toBe("merged transcript");
    expect(merged[0]?.transcript).toBe("merged transcript");
  });

  it("keeps canonical transcription when a notification seed is reconciled", () => {
    const seed = voice({
      id: "seed-1",
      media: { ...audioBase, id: "" },
    });
    seed.raw_metadata = {
      notification_seed: true,
      notification_media_placeholder: true,
    };
    const canonical = voice({
      id: "seed-1",
      media: {
        ...audioBase,
        transcription: "from canonical",
        transcription_status: "ready",
      },
    });
    const next = insertMessage(pages(seed), canonical);
    expect(only(next).media?.id).toBe("media-1");
    expect(only(next).media?.transcription).toBe("from canonical");
    expect(only(next).raw_metadata).toBeNull();
  });

  it("keeps the chat row's last-message transcript when a compact echo lands", () => {
    const ready = voice({
      media: {
        ...audioBase,
        transcription: "row transcript",
        transcription_status: "ready",
      },
    });
    const row = {
      chat: {
        id: "chat-1",
        title: "Chat",
        kind: "direct",
        last_message_at: ready.timestamp,
      } as BetaChat,
      last_message: ready,
    } satisfies ChatRow;
    const next = applyMessageToChats([row], voice(), null);
    expect(next[0]?.last_message?.media?.transcription).toBe("row transcript");
    expect(next[0]?.last_message?.transcript).toBe("row transcript");
  });

  it("does not merge transcription across different media ids", () => {
    const merged = mergeMediaTranscription(
      { ...audioBase, transcription: "old media", transcription_status: "ready" } as BetaMessage["media"],
      { ...audioBase, id: "media-2" } as BetaMessage["media"],
    );
    expect(merged?.id).toBe("media-2");
    expect(merged?.transcription).toBeUndefined();
  });
});

describe("applying transcription results to a message", () => {
  it("writes ready text, status and language into media and message", () => {
    const updated = applyTranscriptionToMessage(voice(), result());
    expect(updated.media?.transcription).toBe("hello from the voice note");
    expect(updated.media?.transcription_status).toBe("ready");
    expect(updated.transcript).toBe("hello from the voice note");
    expect(updated.transcript_language).toBe("en");
  });

  it("keeps an old transcript visible while a retry is pending or failed", () => {
    const ready = applyTranscriptionToMessage(voice(), result());
    const pending = applyTranscriptionToMessage(
      ready,
      result({ status: "pending", text: null, language: null }),
    );
    expect(pending.media?.transcription).toBe("hello from the voice note");
    expect(pending.media?.transcription_status).toBe("pending");
    expect(messageTranscript(pending)).toBe("hello from the voice note");

    const failed = applyTranscriptionToMessage(
      ready,
      result({ status: "failed", text: null, error: "not_audio" }),
    );
    expect(failed.media?.transcription).toBe("hello from the voice note");
    expect(messageTranscript(failed)).toBe("hello from the voice note");
  });

  it("marks failure/unavailable without inventing text", () => {
    const failed = applyTranscriptionToMessage(
      voice(),
      result({ status: "failed", text: null }),
    );
    expect(failed.media?.transcription_status).toBe("failed");
    expect(failed.transcript).toBeNull();
    const unavailable = applyTranscriptionToMessage(
      voice(),
      result({ status: "unavailable", text: null }),
    );
    expect(unavailable.media?.transcription_status).toBe("unavailable");
    expect(unavailable.transcript).toBeNull();
  });
});

describe("transcription UI state", () => {
  it("offers Transcribe on saved server audio notes", () => {
    expect(canTranscribeMessage(voice())).toBe(true);
    expect(canTranscribeMessage(voice({ kind: "audio" }))).toBe(true);
    expect(transcriptionView(voice())).toMatchObject({
      state: "idle",
      canStart: true,
      transcript: null,
    });
  });

  it("hides local/outbox/seed/unsent/deleted/non-audio notes", () => {
    expect(canTranscribeMessage(voice({ id: "local:123:4" }))).toBe(false);
    expect(canTranscribeMessage(voice({ id: "notification:chat:1:2" }))).toBe(false);
    expect(canTranscribeMessage(voice({ status: "pending" }))).toBe(false);
    expect(canTranscribeMessage(voice({ status: "failed" }))).toBe(false);
    expect(canTranscribeMessage(voice({ deleted: true }))).toBe(false);
    expect(canTranscribeMessage(voice({ kind: "text" }))).toBe(false);
    expect(
      canTranscribeMessage(voice({ media: { ...audioBase, id: "" } })),
    ).toBe(false);
    expect(
      canTranscribeMessage(
        voice({ media: { ...audioBase, id: "notification-media:1" } }),
      ),
    ).toBe(false);
    const seeded = voice();
    seeded.raw_metadata = { notification_seed: true };
    expect(canTranscribeMessage(seeded)).toBe(false);
    const placeholderSeed = voice();
    placeholderSeed.raw_metadata = { notification_media_placeholder: true };
    expect(canTranscribeMessage(placeholderSeed)).toBe(false);
    expect(canTranscribeMessage(null)).toBe(false);
    expect(
      transcriptionView(voice({ id: "local:1:2" })).state,
    ).toBe("hidden");
  });

  it("moves through pending, ready, failed and unavailable states", () => {
    expect(
      transcriptionView(
        voice({
          media: { ...audioBase, transcription_status: "pending" },
        }),
      ),
    ).toMatchObject({ state: "pending", canStart: false });

    expect(
      transcriptionView(
        voice({
          media: {
            ...audioBase,
            transcription: "done",
            transcription_status: "ready",
          },
        }),
      ),
    ).toMatchObject({
      state: "ready",
      transcript: "done",
      canStart: false,
    });

    expect(
      transcriptionView(
        voice({
          media: { ...audioBase, transcription_status: "failed" },
        }),
      ),
    ).toMatchObject({
      state: "failed",
      errorKind: "failed",
      canStart: true,
    });

    expect(
      transcriptionView(
        voice({
          media: { ...audioBase, transcription_status: "unavailable" },
        }),
      ),
    ).toMatchObject({ state: "unavailable", canStart: false });

    // A ready status without text still polls/fetches the text.
    expect(
      transcriptionView(
        voice({
          media: { ...audioBase, transcription_status: "ready" },
        }),
      ),
    ).toMatchObject({ state: "pending" });
  });

  it("chooses friendly error and unavailable states from local request state", () => {
    const note = voice();
    expect(
      transcriptionView(note, { requesting: true }),
    ).toMatchObject({ state: "pending" });
    expect(
      transcriptionView(note, { errorKind: "locked" }),
    ).toMatchObject({
      state: "failed",
      errorKind: "locked",
      canStart: true,
    });
    expect(
      transcriptionView(note, { errorKind: "notAudio" }),
    ).toMatchObject({
      state: "unavailable",
      errorKind: "notAudio",
      canStart: false,
    });
    expect(
      transcriptionView(note, { errorKind: "unsupported" }),
    ).toMatchObject({ state: "unavailable", canStart: false });
    expect(
      transcriptionView(
        voice({
          media: { ...audioBase, transcription_status: "pending" },
        }),
        { pollTimedOut: true },
      ),
    ).toMatchObject({
      state: "failed",
      errorKind: "timeout",
      canStart: true,
    });
    // Text wins over a stale local error.
    expect(
      transcriptionView(
        voice({
          media: {
            ...audioBase,
            transcription: "arrived",
            transcription_status: "ready",
          },
        }),
        { errorKind: "offline" },
      ).state,
    ).toBe("ready");
  });
});

describe("transcription error mapping", () => {
  it("maps locked/auth/not-audio/unsupported/limits and transport errors", () => {
    expect(transcriptionErrorKind(new ApiError(423, "locked", "x"))).toBe("locked");
    expect(transcriptionErrorKind(new ApiError(401, "unauthorized", "x"))).toBe("auth");
    expect(transcriptionErrorKind(new ApiError(400, "not_audio", "x"))).toBe("notAudio");
    expect(transcriptionErrorKind(new ApiError(422, "not_audio", "x"))).toBe("notAudio");
    expect(transcriptionErrorKind(new ApiError(404, "not_found", "x"))).toBe("unsupported");
    expect(transcriptionErrorKind(new ApiError(405, "method", "x"))).toBe("unsupported");
    expect(transcriptionErrorKind(new ApiError(501, "unimplemented", "x"))).toBe("unsupported");
    expect(transcriptionErrorKind(new ApiError(413, "too_large", "x"))).toBe("tooLarge");
    expect(transcriptionErrorKind(new ApiError(429, "rate_limited", "x"))).toBe("rateLimited");
    expect(transcriptionErrorKind(new ApiError(0, "network_error", "x"))).toBe("offline");
    expect(transcriptionErrorKind(new ApiError(0, "timeout", "x"))).toBe("offline");
    expect(transcriptionErrorKind(new Error("boom"))).toBe("generic");
    expect(
      transcriptionResultErrorKind(
        result({ status: "failed", text: null, error: "not_audio" }),
      ),
    ).toBe("notAudio");
    expect(
      transcriptionResultErrorKind(
        result({ status: "failed", text: null, error: null }),
      ),
    ).toBe("failed");
  });

  it("maps each error kind to a localized translation key", () => {
    expect(transcriptionErrorMessageKey("offline")).toBe("offline.transcribe");
    expect(transcriptionErrorMessageKey("locked")).toBe("voice.transcriptionLocked");
    expect(transcriptionErrorMessageKey("auth")).toBe("err.sessionEnded");
    expect(transcriptionErrorMessageKey("notAudio")).toBe("voice.transcriptionNotAudio");
    expect(transcriptionErrorMessageKey("unsupported")).toBe("voice.transcriptionUnsupported");
    expect(transcriptionErrorMessageKey("tooLarge")).toBe("voice.transcriptionTooLarge");
    expect(transcriptionErrorMessageKey("rateLimited")).toBe("voice.transcriptionRateLimited");
    expect(transcriptionErrorMessageKey("timeout")).toBe("voice.transcriptionTimeout");
    expect(transcriptionErrorMessageKey("failed")).toBe("voice.transcriptionFailed");
    expect(transcriptionErrorMessageKey(null)).toBe("voice.transcriptionFailed");
  });
});

describe("transcription polling bounds", () => {
  it("polls every 1.5-2 seconds and stops within a bounded timeout", () => {
    expect(TRANSCRIPTION_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(1500);
    expect(TRANSCRIPTION_POLL_INTERVAL_MS).toBeLessThanOrEqual(2000);
    expect(TRANSCRIPTION_POLL_TIMEOUT_MS).toBeLessThanOrEqual(120_000);
    expect(TRANSCRIPTION_POLL_TIMEOUT_MS).toBeGreaterThan(
      TRANSCRIPTION_POLL_INTERVAL_MS,
    );
  });

  it("continues while pending/visible and stops on terminal/background/timeout", () => {
    const base = {
      status: "pending" as TranscriptionStatus,
      hasTranscript: false,
      active: true,
      elapsedMs: 1000,
    };
    expect(shouldPollTranscription(base)).toBe(true);
    expect(shouldPollTranscription({ ...base, active: false })).toBe(false);
    expect(shouldPollTranscription({ ...base, hasTranscript: true })).toBe(false);
    expect(shouldPollTranscription({ ...base, status: "failed" })).toBe(false);
    expect(shouldPollTranscription({ ...base, status: "unavailable" })).toBe(false);
    expect(shouldPollTranscription({ ...base, status: "none" })).toBe(false);
    expect(shouldPollTranscription({ ...base, status: "ready" })).toBe(true);
    expect(
      shouldPollTranscription({
        ...base,
        elapsedMs: TRANSCRIPTION_POLL_TIMEOUT_MS,
      }),
    ).toBe(false);
  });
});
