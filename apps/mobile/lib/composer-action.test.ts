//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { composerAction, type ComposerActionInput } from "./composer-action";

/** An empty field, voice notes available, not editing, not recording. */
const base: ComposerActionInput = {
  hasContent: false,
  canVoice: true,
  editing: false,
};

describe("composer action", () => {
  it("is a microphone on an empty field that can record", () => {
    expect(composerAction(base)).toBe("mic");
  });

  it("is send once the field holds text", () => {
    expect(composerAction({ ...base, hasContent: true })).toBe("send");
  });

  it("is send when the source has no voice notes", () => {
    expect(composerAction({ ...base, canVoice: false })).toBe("send");
  });

  it("is send while editing, even on an empty field", () => {
    expect(composerAction({ ...base, editing: true })).toBe("send");
  });

  it("keeps the microphone for the whole take, even with text staged", () => {
    expect(composerAction({ ...base, recording: true })).toBe("mic");
    expect(
      composerAction({ ...base, hasContent: true, recording: true }),
    ).toBe("mic");
  });

  it("never offers the microphone while editing, whatever the rest says", () => {
    for (const hasContent of [false, true]) {
      for (const canVoice of [false, true]) {
        for (const recording of [false, true]) {
          expect(
            composerAction({ hasContent, canVoice, editing: true, recording }),
          ).toBe("send");
        }
      }
    }
  });

  it("covers the remaining empty-field, no-voice combinations", () => {
    expect(
      composerAction({ hasContent: false, canVoice: false, editing: false }),
    ).toBe("send");
    expect(
      composerAction({
        hasContent: false,
        canVoice: false,
        editing: false,
        recording: false,
      }),
    ).toBe("send");
  });
});
