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
      }),
    ).toEqual([]);
  });
});
