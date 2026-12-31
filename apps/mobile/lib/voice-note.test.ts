import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  normalizeMessage,
  voiceNoteBars,
  waveformBars,
} from "./beta";

const mobileRoot = decodeURIComponent(
  new URL("../", import.meta.url).pathname,
);

describe("voice-note playback waveform", () => {
  it("prefers the real server waveform over the deterministic fallback", () => {
    const real = voiceNoteBars([100, 0, 100, 0], "media-1", 4);
    expect(real).toEqual([1, 0.08, 1, 0.08]);
    expect(real).not.toEqual(waveformBars("media-1", 4));
  });

  it("resamples long server waveforms to the bubble bar count", () => {
    const peaks = Array.from({ length: 64 }, (_, index) => (index === 32 ? 100 : 0));
    const bars = voiceNoteBars(peaks, "media-1", 24);
    expect(bars).toHaveLength(24);
    expect(Math.max(...bars)).toBe(1);
  });

  it("falls back to the deterministic media-id waveform for old notes", () => {
    expect(voiceNoteBars(null, "media-1", 8)).toEqual(
      waveformBars("media-1", 8),
    );
    expect(voiceNoteBars(undefined, "media-1", 8)).toEqual(
      waveformBars("media-1", 8),
    );
    expect(voiceNoteBars([], "media-1", 8)).toEqual(
      waveformBars("media-1", 8),
    );
  });

  it("normalizes waveform peaks on incoming messages while keeping fallback media intact", () => {
    const message = normalizeMessage({
      id: "m1",
      chat_id: "c1",
      kind: "voice",
      media: {
        id: "media-1",
        kind: "audio",
        mime_type: "audio/mp4",
        file_name: "note.m4a",
        size_bytes: 10,
        width: null,
        height: null,
        duration_ms: 4200,
        thumbnail_available: false,
        waveform: [0, 55.4, 130, -4],
      },
    });
    expect(message?.media?.waveform).toEqual([0, 55, 100, 0]);

    const old = normalizeMessage({
      id: "m2",
      chat_id: "c1",
      kind: "voice",
      media: {
        id: "media-2",
        kind: "audio",
        mime_type: "audio/mp4",
        file_name: "old.m4a",
        size_bytes: 10,
        width: null,
        height: null,
        duration_ms: 4200,
        thumbnail_available: false,
      },
    });
    expect(old?.media?.waveform).toBeUndefined();
    expect(voiceNoteBars(old?.media?.waveform, "media-2", 8)).toEqual(
      waveformBars("media-2", 8),
    );
  });
});

describe("voice-note component wiring", () => {
  const source = readFileSync(`${mobileRoot}components/voice-note.tsx`, "utf8");

  it("uses the real waveform helper and supports tap-to-seek", () => {
    expect(source).toContain("voiceNoteBars(media.waveform");
    expect(source).toContain("seekSecondsFromTap");
    expect(source).toContain("player.seekTo(");
    expect(source).toContain("playedBars");
  });

  it("wires inline transcription with API, WS cache sync and polling bounds", () => {
    expect(source).toContain("api.transcribeMessage(message.id)");
    expect(source).toContain("api.getTranscript(message.id)");
    expect(source).toContain("TRANSCRIPTION_POLL_INTERVAL_MS");
    expect(source).toContain("TRANSCRIPTION_POLL_TIMEOUT_MS");
    expect(source).toContain("shouldPollTranscription");
    expect(source).toContain("AppState.addEventListener");
    expect(source).toContain("insertMessage(pages, applyTranscriptionToMessage");
    expect(source).toContain("scheduleQueryCacheSave");
    expect(source).toContain("useOffline");
    expect(source).toContain("transcriptionErrorKind(error)");
    expect(source).toContain("transcriptionErrorMessageKey");
  });

  it("renders localized transcript states with copy/share and selectable text", () => {
    for (const key of [
      "voice.transcribe",
      "voice.transcribing",
      "voice.transcript",
      "voice.transcriptLabel",
      "voice.showTranscript",
      "voice.hideTranscript",
      "voice.transcriptionRetry",
      "voice.copyTranscript",
      "voice.shareTranscript",
      "voice.shareAudio",
      "voice.shareAudioFailed",
      "voice.transcriptShareHeader",
      "voice.transcriptCopied",
      "voice.transcriptionUnavailable",
      "voice.messageLabel",
      "voice.openInAudioApp",
      "offline.transcribe",
    ]) {
      expect(source, key).toContain(`"${key}"`);
    }
    expect(source).not.toContain("supplied by the bridge");
    expect(source).not.toContain('"Voice message"');
    expect(source).not.toContain('"Open in audio app"');
    expect(source).toContain("Clipboard.setStringAsync(transcript)");
    expect(source).toContain("buildTranscriptSharePayload(transcript");
    expect(source).toContain("shareText(payload)");
    expect(source).toContain("shareMediaWithFallback");
    expect(source).not.toContain("Share.share(");
    expect(source).toContain("selectable");
    expect(source).toContain("ScrollView");
    expect(source).toContain("nestedScrollEnabled");
    expect(source).toContain("writingDirection");
    expect(source).toContain("accessibilityLiveRegion");
    expect(source).toContain("accessibilityState");
    expect(source).toContain("minHeight: layout.touch");
  });
});
