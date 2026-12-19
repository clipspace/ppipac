import { describe, expect, it } from "vitest";

import {
  DEFAULT_GEN_Z_STATE,
  GEN_Z_STORE_KEY,
  answerGenZ,
  parseGenZState,
  setGenZEnabled,
  setGenZSingleEmojiMemes,
  shouldAskGenZ,
  singleEmojiMemesActive,
} from "./gen-z-mode";

describe("Gen Z mode state", () => {
  it("has a stable storage key and defaults off and unasked", () => {
    expect(GEN_Z_STORE_KEY).toBe("ppipac.genZMode.v1");
    expect(DEFAULT_GEN_Z_STATE).toEqual({
      enabled: false,
      asked: false,
      singleEmojiMemes: true,
    });
    expect(parseGenZState(null)).toEqual(DEFAULT_GEN_Z_STATE);
    expect(parseGenZState("nope")).toEqual(DEFAULT_GEN_Z_STATE);
    expect(parseGenZState([1, 2])).toEqual(DEFAULT_GEN_Z_STATE);
    expect(parseGenZState({})).toEqual(DEFAULT_GEN_Z_STATE);
  });

  it("reads a stored record leniently, one bad key at a time", () => {
    expect(parseGenZState({ enabled: true, asked: true })).toEqual({
      enabled: true,
      asked: true,
      singleEmojiMemes: true,
    });
    expect(
      parseGenZState({ enabled: true, asked: true, singleEmojiMemes: false }),
    ).toEqual({ enabled: true, asked: true, singleEmojiMemes: false });
    expect(parseGenZState({ enabled: true, asked: "yes" })).toEqual({
      enabled: true,
      asked: false,
      singleEmojiMemes: true,
    });
    expect(parseGenZState({ enabled: 1, asked: true })).toEqual({
      enabled: false,
      asked: true,
      singleEmojiMemes: true,
    });
  });

  it("asks once and stays dismissed after either answer", () => {
    expect(shouldAskGenZ(DEFAULT_GEN_Z_STATE)).toBe(true);
    const yes = answerGenZ(DEFAULT_GEN_Z_STATE, true);
    expect(yes).toEqual({ enabled: true, asked: true, singleEmojiMemes: true });
    expect(shouldAskGenZ(yes)).toBe(false);
    const no = answerGenZ(DEFAULT_GEN_Z_STATE, false);
    expect(no).toEqual({ enabled: false, asked: true, singleEmojiMemes: true });
    expect(shouldAskGenZ(no)).toBe(false);
  });

  it("toggles the mode from Settings without re-arming the prompt", () => {
    const answered = answerGenZ(DEFAULT_GEN_Z_STATE, false);
    const on = setGenZEnabled(answered, true);
    expect(on).toEqual({ enabled: true, asked: true, singleEmojiMemes: true });
    expect(shouldAskGenZ(on)).toBe(false);
    const off = setGenZEnabled(on, false);
    expect(off).toEqual({ enabled: false, asked: true, singleEmojiMemes: true });
    // No-op keeps the same object.
    expect(setGenZEnabled(off, false)).toBe(off);
  });

  it("keeps the single-emoji meme toggle in the same Gen Z record", () => {
    const on = setGenZEnabled(DEFAULT_GEN_Z_STATE, true);
    // On by default as soon as Gen Z mode is enabled.
    expect(on.singleEmojiMemes).toBe(true);
    expect(singleEmojiMemesActive(on)).toBe(true);
    // Off while Gen Z mode is off, even though the preference defaults on.
    expect(singleEmojiMemesActive(DEFAULT_GEN_Z_STATE)).toBe(false);

    const memesOff = setGenZSingleEmojiMemes(on, false);
    expect(memesOff).toEqual({
      enabled: true,
      asked: false,
      singleEmojiMemes: false,
    });
    expect(singleEmojiMemesActive(memesOff)).toBe(false);
    // Turning Gen Z mode off also suppresses them; the choice survives.
    const modeOff = setGenZEnabled(memesOff, false);
    expect(modeOff.singleEmojiMemes).toBe(false);
    expect(setGenZSingleEmojiMemes(memesOff, false)).toBe(memesOff);
  });
});
