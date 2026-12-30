import { describe, expect, it } from "vitest";

import { summarizeDraftHandoff } from "./composer-submit";

describe("composer local handoff", () => {
  it("clears the whole draft immediately once every local persist succeeded", () => {
    const summary = summarizeDraftHandoff(
      [{ ok: true }, { ok: true }],
      ["photo-a", "photo-b"],
      "caption",
    );
    expect(summary).toEqual({
      allSaved: true,
      firstSaved: true,
      clearText: "caption",
      clearedKeys: ["photo-a", "photo-b"],
      keptKeys: [],
      error: null,
    });
  });

  it("keeps only the media that failed to persist locally", () => {
    const error = new Error("disk full");
    const summary = summarizeDraftHandoff(
      [{ ok: true }, { ok: false, reason: error }],
      ["photo-a", "photo-b"],
      "caption",
    );
    expect(summary.allSaved).toBe(false);
    expect(summary.firstSaved).toBe(true);
    expect(summary.clearText).toBe("caption");
    expect(summary.clearedKeys).toEqual(["photo-a"]);
    expect(summary.keptKeys).toEqual(["photo-b"]);
    expect(summary.error).toBe(error);
  });

  it("keeps the text when the first (text-bearing) local persist fails", () => {
    const error = new Error("storage unavailable");
    const summary = summarizeDraftHandoff(
      [{ ok: false, reason: error }],
      [],
      "hello",
    );
    expect(summary.allSaved).toBe(false);
    expect(summary.firstSaved).toBe(false);
    expect(summary.clearText).toBeNull();
    expect(summary.error).toBe(error);
  });
});
