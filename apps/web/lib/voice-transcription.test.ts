import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@ppipac/contracts";

import { ApiError, api, configureApi, setApiToken } from "@/lib/api";
import { dictionaries, SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import {
  TRANSCRIPT_MAX_POLLS,
  TRANSCRIPT_POLL_INTERVAL_MS,
  canTranscribeMessage,
  copyTranscriptText,
  initialTranscriptUiState,
  mergeMediaTranscription,
  parseTranscriptResponse,
  pollTranscript,
  shareTranscriptText,
  transcriptErrorKind,
  transcriptResultUpdate,
  transcriptUiReducer,
  voiceTranscriptState,
  type MessageTranscript,
} from "@/lib/media";
import {
  mergeCachedMessages,
  mergeServerMessages,
  sanitizeMessageForCache,
} from "@/lib/message-store";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function transcript(
  patch: Partial<MessageTranscript> = {},
): MessageTranscript {
  return {
    message_id: "msg-1",
    status: "ready",
    text: "Hello there",
    language: "en",
    error: null,
    ...patch,
  };
}

function audioMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "20000000-0000-4000-8000-000000000001",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "30000000-0000-4000-8000-000000000001",
    direction: "incoming",
    kind: "audio",
    text: null,
    media: {
      id: "media-voice-1",
      kind: "audio",
      mime_type: "audio/ogg",
      file_name: "voice.ogg",
      size_bytes: 1200,
      width: null,
      height: null,
      duration_ms: 4200,
      thumbnail_available: false,
      voice_note: true,
      transcription: null,
      transcription_status: null,
    },
    timestamp: "2026-12-31T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

afterEach(() => {
  configureApi({
    getToken: () => null,
    onUnauthorized: null,
    onLocked: null,
  });
  setApiToken(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("transcript API helpers", () => {
  it("POSTs /transcribe and parses a ready 200 answer", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        message_id: "msg-1",
        status: "ready",
        text: "  hi from stt  ",
        language: "cs",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.transcribeMessage("msg-1");
    expect(result).toEqual({
      message_id: "msg-1",
      status: "ready",
      text: "hi from stt",
      language: "cs",
      error: null,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/api/v1/messages/msg-1/transcribe");
    expect(init.method).toBe("POST");
  });

  it("accepts a 202 pending POST answer", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ message_id: "msg-1", status: "pending" }, 202),
      ),
    );
    await expect(api.transcribeMessage("msg-1")).resolves.toMatchObject({
      status: "pending",
      text: null,
    });
  });

  it("GETs /transcript with an abort signal and parses terminal states", async () => {
    setApiToken("token");
    const controller = new AbortController();
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        message_id: "msg-1",
        status: "unavailable",
        error: "no_stt_provider",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      api.getTranscript("msg-1", controller.signal),
    ).resolves.toEqual({
      message_id: "msg-1",
      status: "unavailable",
      text: null,
      language: null,
      error: "no_stt_provider",
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/api/v1/messages/msg-1/transcript");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.signal).toBe(controller.signal);
  });

  it("rejects malformed transcript responses", async () => {
    setApiToken("token");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ nope: true })));
    await expect(api.transcribeMessage("msg-1")).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("maps 423, not_audio, limits, unsupported and offline failures", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ error: { code: "locked", message: "locked" } }, 423),
      ),
    );
    const locked = await api.transcribeMessage("msg-1").catch((e: unknown) => e);
    expect(locked).toBeInstanceOf(ApiError);
    expect(transcriptErrorKind(locked)).toBe("locked");

    const notAudio = new ApiError(422, "not_audio", "not audio");
    expect(transcriptErrorKind(notAudio)).toBe("not_audio");
    const badRequest = new ApiError(400, "not_audio", "not audio");
    expect(transcriptErrorKind(badRequest)).toBe("not_audio");
    expect(
      transcriptErrorKind(new ApiError(429, "rate_limited", "slow down")),
    ).toBe("busy");
    expect(
      transcriptErrorKind(new ApiError(501, "unsupported_capability", "nope")),
    ).toBe("unavailable");
    expect(
      transcriptErrorKind(new ApiError(0, "server_unreachable", "offline")),
    ).toBe("offline");
    expect(
      transcriptErrorKind(new ApiError(500, "internal", "boom")),
    ).toBe("failed");
    expect(
      transcriptErrorKind(new ApiError(500, "internal", "boom"), false),
    ).toBe("offline");
  });

  it("parses permissive transcript payloads", () => {
    expect(
      parseTranscriptResponse({ message_id: "m", text: "legacy" }),
    ).toMatchObject({ status: "ready", text: "legacy" });
    expect(parseTranscriptResponse({ message_id: "m", status: "queued" })).toMatchObject({
      status: "pending",
    });
    expect(
      parseTranscriptResponse(
        { status: "ready", text: "fallback id" },
        "m",
      ),
    ).toMatchObject({ message_id: "m", status: "ready" });
    expect(parseTranscriptResponse({ status: "ready" })).toBeNull();
    expect(parseTranscriptResponse("nope")).toBeNull();
  });
});

describe("voice transcript message state", () => {
  it("prefers legacy metadata transcript then media transcription", () => {
    expect(
      voiceTranscriptState({
        raw_metadata: { transcript: "  meta  " },
        media: { transcription: "media", transcription_status: "ready" },
      }),
    ).toEqual({ status: "ready", text: "meta" });
    expect(
      voiceTranscriptState({
        raw_metadata: null,
        media: { transcription: "  media text ", transcription_status: "ready" },
      }),
    ).toEqual({ status: "ready", text: "media text" });
    expect(
      voiceTranscriptState({
        raw_metadata: null,
        media: { transcription: "   ", transcription_status: "pending" },
      }),
    ).toEqual({ status: "pending", text: null });
    expect(
      voiceTranscriptState({
        media: { transcription: null, transcription_status: "failed" },
      }),
    ).toEqual({ status: "failed", text: null });
  });

  it("only offers transcription for real server message ids", () => {
    expect(canTranscribeMessage(audioMessage())).toBe(true);
    expect(canTranscribeMessage(audioMessage({ id: "local:abc" }))).toBe(false);
    expect(canTranscribeMessage(audioMessage({ id: "local-1" }))).toBe(false);
    expect(canTranscribeMessage(audioMessage({ id: "notification:1" }))).toBe(false);
    expect(canTranscribeMessage(audioMessage({ id: "" }))).toBe(false);
    expect(
      canTranscribeMessage(audioMessage({ status: "pending", id: "local:1" })),
    ).toBe(false);
    expect(canTranscribeMessage(audioMessage({ status: "failed" }))).toBe(false);
    expect(canTranscribeMessage(audioMessage({ deleted: true }))).toBe(false);
  });

  it("merges transcription fields from WS/refetch/cache without losing them", () => {
    const current = audioMessage({
      media: {
        ...audioMessage().media!,
        transcription: "old text",
        transcription_status: "ready",
      },
    });
    const incoming = audioMessage({
      media: {
        ...audioMessage().media!,
        transcription: "new text",
        transcription_status: "ready",
      },
    });
    const ws = mergeServerMessages([current], [incoming])[0]!;
    expect(ws.media?.transcription).toBe("new text");
    expect(ws.media?.transcription_status).toBe("ready");

    // A compact row omitting the extra media fields keeps the known transcript.
    const compact = audioMessage({
      media: { ...audioMessage().media! },
    });
    delete (compact.media as { transcription?: unknown }).transcription;
    delete (compact.media as { transcription_status?: unknown })
      .transcription_status;
    const preserved = mergeServerMessages([ws], [compact])[0]!;
    expect(preserved.media?.transcription).toBe("new text");
    expect(preserved.media?.transcription_status).toBe("ready");

    // Explicit null/status still clears it.
    const cleared = audioMessage({
      media: {
        ...audioMessage().media!,
        transcription: null,
        transcription_status: "pending",
      },
    });
    expect(
      mergeMediaTranscription(cleared.media!, ws.media!) as {
        transcription?: string | null;
        transcription_status?: string | null;
      },
    ).toMatchObject({ transcription: null, transcription_status: "pending" });
    expect(mergeServerMessages([ws], [cleared])[0]?.media).toMatchObject({
      transcription: null,
      transcription_status: "pending",
    });

    // Cache hydration and sanitization keep the fields too.
    const cached = mergeCachedMessages(
      [audioMessage()],
      [
        audioMessage({
          media: {
            ...audioMessage().media!,
            transcription: "hydrated text",
            transcription_status: "ready",
          },
        }),
      ],
    )[0]!;
    expect(cached.media?.transcription).toBe("hydrated text");
    expect(sanitizeMessageForCache(cached).media?.transcription).toBe(
      "hydrated text",
    );
  });
});

describe("transcript UI state machine", () => {
  it("moves idle -> submitting -> polling -> ready and auto-ready", () => {
    let state = initialTranscriptUiState("none", null);
    expect(state.phase).toBe("idle");
    state = transcriptUiReducer(state, { type: "start" });
    expect(state.phase).toBe("submitting");
    state = transcriptUiReducer(state, {
      type: "result",
      result: transcript({ status: "pending", text: null }),
      source: "post",
    });
    expect(state.phase).toBe("polling");
    state = transcriptUiReducer(state, {
      type: "result",
      result: transcript({ status: "pending", text: null }),
      source: "poll",
    });
    expect(state.phase).toBe("polling");
    state = transcriptUiReducer(state, {
      type: "result",
      result: transcript({ status: "ready", text: " Done " }),
      source: "poll",
    });
    expect(state).toEqual({ phase: "ready", text: "Done", errorKind: null });
  });

  it("handles POST ready directly and failed/retry transitions", () => {
    let state = initialTranscriptUiState("none", null);
    state = transcriptUiReducer(state, {
      type: "result",
      result: transcript({ status: "ready", text: "Instant" }),
      source: "post",
    });
    expect(state).toEqual({ phase: "ready", text: "Instant", errorKind: null });

    let failed = initialTranscriptUiState("none", null);
    failed = transcriptUiReducer(failed, {
      type: "error",
      error: new ApiError(0, "server_unreachable", "offline"),
    });
    expect(failed).toEqual({
      phase: "failed",
      text: null,
      errorKind: "offline",
    });
    failed = transcriptUiReducer(failed, { type: "start" });
    expect(failed).toEqual({ phase: "submitting", text: null, errorKind: null });
    failed = transcriptUiReducer(failed, {
      type: "result",
      result: transcript({ status: "failed", text: null, error: "stt_down" }),
      source: "post",
    });
    expect(failed).toMatchObject({ phase: "failed", errorKind: "failed" });
    failed = transcriptUiReducer(failed, { type: "start" });
    failed = transcriptUiReducer(failed, {
      type: "result",
      result: transcript({ status: "ready", text: "Retry worked" }),
      source: "post",
    });
    expect(failed).toEqual({
      phase: "ready",
      text: "Retry worked",
      errorKind: null,
    });
  });

  it("maps errors to locked/not_audio/busy/unavailable/timeout", () => {
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "error",
        error: new ApiError(423, "locked", "locked"),
      }),
    ).toMatchObject({ phase: "failed", errorKind: "locked" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "error",
        error: new ApiError(422, "not_audio", "nope"),
      }),
    ).toMatchObject({ phase: "unavailable", errorKind: "not_audio" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "error",
        error: new ApiError(429, "rate_limited", "busy"),
      }),
    ).toMatchObject({ phase: "failed", errorKind: "busy" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "result",
        result: transcript({ status: "failed", text: null, error: "timeout" }),
        source: "poll",
      }),
    ).toMatchObject({ phase: "failed", errorKind: "timeout" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "result",
        result: transcript({ status: "ready", text: "   " }),
        source: "post",
      }),
    ).toMatchObject({ phase: "failed", errorKind: "failed" });
  });

  it("syncs WS/parent updates and keeps local pending/error overlays", () => {
    let state = initialTranscriptUiState("none", null);
    state = transcriptUiReducer(state, {
      type: "sync",
      status: "pending",
      text: null,
    });
    expect(state.phase).toBe("polling");
    state = transcriptUiReducer(state, {
      type: "sync",
      status: "none",
      text: null,
    });
    expect(state.phase).toBe("polling");
    state = transcriptUiReducer(state, {
      type: "sync",
      status: "ready",
      text: "From WS",
    });
    expect(state).toEqual({ phase: "ready", text: "From WS", errorKind: null });
    expect(
      transcriptUiReducer(state, {
        type: "sync",
        status: "pending",
        text: null,
      }),
    ).toEqual(state);

    let localError = transcriptUiReducer(
      initialTranscriptUiState("none", null),
      {
        type: "error",
        error: new ApiError(0, "server_unreachable", "offline"),
      },
    );
    localError = transcriptUiReducer(localError, {
      type: "sync",
      status: "pending",
      text: null,
    });
    expect(localError).toMatchObject({ phase: "failed", errorKind: "offline" });

    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "sync",
        status: "unavailable",
        text: null,
      }),
    ).toMatchObject({ phase: "unavailable" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("none", null), {
        type: "sync",
        status: "failed",
        text: null,
      }),
    ).toMatchObject({ phase: "failed", errorKind: "failed" });
    expect(
      transcriptUiReducer(initialTranscriptUiState("ready", "text"), {
        type: "sync",
        status: "none",
        text: "text",
      }),
    ).toEqual({ phase: "ready", text: "text", errorKind: null });
    expect(
      transcriptResultUpdate(transcript({ status: "pending", text: null })),
    ).toEqual({ status: "pending", text: null });
    expect(
      transcriptResultUpdate(transcript({ status: "ready", text: " ok " })),
    ).toEqual({ status: "ready", text: "ok" });
    expect(transcriptResultUpdate(transcript({ status: "failed" }))).toEqual({
      status: "failed",
      text: null,
    });
    expect(
      transcriptResultUpdate(transcript({ status: "unavailable" })),
    ).toEqual({ status: "unavailable", text: null });
  });
});

describe("transcript polling", () => {
  it("polls every 1.75s until ready and stops", async () => {
    vi.useFakeTimers();
    const getTranscript = vi
      .fn<() => Promise<MessageTranscript>>()
      .mockResolvedValueOnce(transcript({ status: "pending", text: null }))
      .mockResolvedValueOnce(transcript({ status: "ready", text: "Done" }));
    const promise = pollTranscript({ messageId: "msg-1", getTranscript });
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS - 1);
    expect(getTranscript).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(getTranscript).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS);
    await expect(promise).resolves.toMatchObject({
      status: "ready",
      text: "Done",
    });
    expect(getTranscript).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS * 3);
    expect(getTranscript).toHaveBeenCalledTimes(2);
  });

  it("stops after the bounded poll cap with a timeout result", async () => {
    vi.useFakeTimers();
    const getTranscript = vi
      .fn()
      .mockResolvedValue(transcript({ status: "pending", text: null }));
    const promise = pollTranscript({
      messageId: "msg-1",
      getTranscript,
      maxAttempts: 3,
    });
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS * 5);
    await expect(promise).resolves.toMatchObject({
      status: "failed",
      error: "timeout",
    });
    expect(getTranscript).toHaveBeenCalledTimes(3);
    expect(TRANSCRIPT_MAX_POLLS).toBeGreaterThanOrEqual(30);
  });

  it("aborts on unmount/signal without further requests", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const getTranscript = vi
      .fn()
      .mockResolvedValue(transcript({ status: "pending", text: null }));
    const promise = pollTranscript({
      messageId: "msg-1",
      getTranscript,
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS);
    expect(getTranscript).toHaveBeenCalledTimes(1);
    controller.abort();
    await expect(promise).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS * 4);
    expect(getTranscript).toHaveBeenCalledTimes(1);
  });

  it("stops when the tab becomes hidden", async () => {
    vi.useFakeTimers();
    let visible = true;
    const getTranscript = vi.fn(async () => {
      visible = false;
      return transcript({ status: "pending", text: null });
    });
    const promise = pollTranscript({
      messageId: "msg-1",
      getTranscript,
      isVisible: () => visible,
    });
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS);
    await expect(promise).resolves.toBeNull();
    expect(getTranscript).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS * 3);
    expect(getTranscript).toHaveBeenCalledTimes(1);
  });

  it("propagates a poll request failure for the error/retry state", async () => {
    vi.useFakeTimers();
    const error = new ApiError(0, "server_unreachable", "offline");
    const getTranscript = vi.fn().mockRejectedValue(error);
    const promise = pollTranscript({
      messageId: "msg-1",
      getTranscript,
    });
    const rejection = promise.catch((cause: unknown) => cause);
    await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_INTERVAL_MS);
    await expect(rejection).resolves.toBe(error);
    expect(getTranscript).toHaveBeenCalledTimes(1);
  });
});

describe("transcript copy and share", () => {
  it("copies with the clipboard API", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyTranscriptText("hello there")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello there");
    await expect(copyTranscriptText("")).resolves.toBe(false);
  });

  it("uses native share and falls back to copy on failure", async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { share });
    await expect(
      shareTranscriptText("hello", "Transcript"),
    ).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ text: "hello", title: "Transcript" });

    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(abort) });
    await expect(shareTranscriptText("hello")).resolves.toBe("cancelled");

    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", {
      share: vi.fn().mockRejectedValue(new Error("not supported")),
      clipboard: { writeText },
    });
    await expect(shareTranscriptText("hello")).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith("hello");

    vi.stubGlobal("navigator", {});
    await expect(shareTranscriptText("hello")).resolves.toBe("failed");
  });
});

describe("voice transcription i18n parity", () => {
  const keys = [
    "voice.transcribe",
    "voice.transcribing",
    "voice.transcriptFailed",
    "voice.retry",
    "voice.machineGenerated",
    "voice.copyTranscript",
    "voice.shareTranscript",
    "voice.copied",
    "voice.copyFailed",
    "voice.transcribeUnavailable",
    "voice.transcribeOffline",
    "voice.transcribeLocked",
    "voice.transcribeAuth",
    "voice.transcribeBusy",
    "voice.transcribeTimeout",
    "voice.transcribeNotAudio",
    "voice.voiceMessage",
    "voice.play",
    "voice.pause",
    "voice.seek",
    "voice.speed",
    "voice.download",
    "voice.playFailed",
  ] as const;

  it("has every voice transcription key in all 19 locales", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(19);
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
  });

  it("translates the new keys in English and Czech", () => {
    expect(dictionaries.en["voice.transcribe"]).toBe("Transcribe");
    expect(dictionaries.cs["voice.transcribe"]).toBe("Přepsat");
    expect(dictionaries.en["voice.transcribing"]).toBe("Transcribing…");
    expect(dictionaries.cs["voice.transcribing"]).toBe("Přepisuji…");
    expect(dictionaries.en["voice.machineGenerated"]).toBe(
      "Machine-generated transcript",
    );
    expect(dictionaries.cs["voice.machineGenerated"]).toBe(
      "Strojově vytvořený přepis",
    );
    for (const key of keys) {
      expect(dictionaries.cs[key], key).not.toBe(dictionaries.en[key]);
      if (key === "voice.speed") {
        expect(dictionaries.en[key]).toContain("{speed}");
        expect(dictionaries.cs[key]).toContain("{speed}");
      }
    }
    expect(dictionaries.en["voice.retry"]).toBe("Retry");
    expect(dictionaries.cs["voice.retry"]).toBe("Zkusit znovu");
  });
});
