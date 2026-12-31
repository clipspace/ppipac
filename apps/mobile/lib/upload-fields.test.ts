import { describe, expect, it } from "vitest";

import { uploadFormFields } from "./upload-fields";

describe("uploadFormFields", () => {
  it("omits every optional flag by default", () => {
    expect(uploadFormFields({})).toEqual([]);
  });

  it("sends the kind and voice-note flag for a recorded voice note", () => {
    expect(uploadFormFields({ kind: "audio", voiceNote: true })).toEqual([
      ["kind", "audio"],
      ["voice_note", "true"],
    ]);
  });

  it("keeps a plain audio attachment off the voice-note path", () => {
    expect(uploadFormFields({ kind: "audio" })).toEqual([["kind", "audio"]]);
    expect(uploadFormFields({ kind: "audio", voiceNote: false })).toEqual([
      ["kind", "audio"],
    ]);
  });

  it("combines voice-note and view-once flags without dropping either", () => {
    expect(
      uploadFormFields({ kind: "audio", viewOnce: true, voiceNote: true }),
    ).toEqual([
      ["kind", "audio"],
      ["view_once", "true"],
      ["voice_note", "true"],
    ]);
  });

  it("sends camera dimensions and clip length as integer form fields", () => {
    expect(
      uploadFormFields({
        kind: "video",
        width: 1080.4,
        height: 1920.6,
        durationMs: 7400.4,
      }),
    ).toEqual([
      ["kind", "video"],
      ["width", "1080"],
      ["height", "1921"],
      ["duration_ms", "7400"],
    ]);
  });

  it("skips non-finite metadata rather than sending NaN", () => {
    expect(
      uploadFormFields({
        width: Number.NaN,
        height: Number.POSITIVE_INFINITY,
        durationMs: Number.NaN,
        waveform: [Number.NaN, Number.POSITIVE_INFINITY],
      }),
    ).toEqual([]);
  });

  it("serializes normalized waveform peaks as capped 0..100 JSON", () => {
    expect(
      uploadFormFields({
        kind: "audio",
        voiceNote: true,
        durationMs: 3200,
        waveform: [0, 24.6, 140, -5],
      }),
    ).toEqual([
      ["kind", "audio"],
      ["voice_note", "true"],
      ["duration_ms", "3200"],
      ["waveform", "[0,25,100,0]"],
    ]);
  });

  it("caps long waveforms at 64 peaks and omits empty ones", () => {
    const many = Array.from({ length: 100 }, (_, index) => index);
    const fields = uploadFormFields({ waveform: many });
    expect(fields).toHaveLength(1);
    expect(fields[0]?.[0]).toBe("waveform");
    const parsed = JSON.parse(fields[0]?.[1] ?? "[]") as number[];
    expect(parsed).toHaveLength(64);
    expect(parsed.every((peak) => peak >= 0 && peak <= 100)).toBe(true);
    expect(uploadFormFields({ waveform: [] })).toEqual([]);
  });
});
