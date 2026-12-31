import { afterEach, describe, expect, it, vi } from "vitest";

import { mediaUploadFields, api, setApiToken } from "./api";

describe("mediaUploadFields", () => {
  it("omits optional metadata by default", () => {
    expect(mediaUploadFields({})).toEqual([]);
  });

  it("sends voice-note flag, duration and waveform JSON", () => {
    expect(
      mediaUploadFields({
        kind: "audio",
        voiceNote: true,
        durationMs: 12_345.6,
        waveform: [0, 30.4, 99.6, 140, -4],
      }),
    ).toEqual([
      ["kind", "audio"],
      ["voice_note", "true"],
      ["duration_ms", "12346"],
      ["waveform", "[0,30,100,100,0]"],
    ]);
  });

  it("keeps plain audio off the voice-note path", () => {
    expect(mediaUploadFields({ kind: "audio" })).toEqual([["kind", "audio"]]);
    expect(
      mediaUploadFields({ kind: "audio", voiceNote: false, waveform: [] }),
    ).toEqual([["kind", "audio"]]);
  });

  it("drops non-finite duration and malformed waveform values", () => {
    expect(
      mediaUploadFields({
        durationMs: Number.NaN,
        waveform: [Number.NaN, 50, Number.POSITIVE_INFINITY],
      }),
    ).toEqual([["waveform", "[50]"]]);
    expect(mediaUploadFields({ durationMs: -1 })).toEqual([]);
  });
});

describe("uploadMedia multipart wiring", () => {
  afterEach(() => {
    setApiToken(null);
    vi.unstubAllGlobals();
  });

  it("appends file, kind and voice metadata to the upload form", async () => {
    setApiToken("token");
    let sent: FormData | null = null;
    class FakeXHR {
      upload = { addEventListener: vi.fn() };
      status = 200;
      statusText = "OK";
      responseText = JSON.stringify({
        media: {
          id: "media-1",
          kind: "audio",
          mime_type: "audio/webm",
          file_name: "voice.webm",
          size_bytes: 3,
          width: null,
          height: null,
          duration_ms: 1500,
          thumbnail_available: false,
          voice_note: true,
          waveform: [10, 50, 90],
        },
      });
      responseType = "";
      timeout = 0;
      private listeners: Record<string, Array<(event: unknown) => void>> = {};

      open = vi.fn();
      setRequestHeader = vi.fn();
      addEventListener(type: string, listener: (event: unknown) => void) {
        this.listeners[type] = [...(this.listeners[type] ?? []), listener];
      }
      send(body: FormData) {
        sent = body;
        for (const listener of this.listeners.load ?? []) listener({});
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    const file = new File([new Uint8Array([1, 2, 3])], "voice.webm", {
      type: "audio/webm",
    });

    const media = await api.uploadMedia(file, {
      kind: "audio",
      voiceNote: true,
      durationMs: 1500.2,
      waveform: [10, 50, 90],
    });

    expect(media.id).toBe("media-1");
    expect(media.waveform).toEqual([10, 50, 90]);
    expect(sent).not.toBeNull();
    expect(sent!.get("kind")).toBe("audio");
    expect(sent!.get("voice_note")).toBe("true");
    expect(sent!.get("duration_ms")).toBe("1500");
    expect(sent!.get("waveform")).toBe("[10,50,90]");
  });
});
