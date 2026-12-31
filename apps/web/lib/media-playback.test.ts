import { describe, expect, it } from "vitest";

import {
  INITIAL_VIDEO_AUDIO,
  isAutoplayBlocked,
  prepareAutoplayAudio,
  recoverFromAutoplayRejection,
  toggleManualMute,
  unmuteOnUserGesture,
} from "./media-playback";
import { dictionaries, SUPPORTED_LOCALES } from "./i18n/locales";

function notAllowedError(): Error {
  const error = new Error("play() failed");
  error.name = "NotAllowedError";
  return error;
}

describe("opened video/reel autoplay audio", () => {
  it("starts unmuted and stays unmuted when autoplay succeeds", () => {
    const ready = prepareAutoplayAudio(INITIAL_VIDEO_AUDIO);
    expect(ready).toEqual({
      muted: false,
      needsTapToUnmute: false,
      manualMute: false,
    });
    // A resolved play() leaves the audio state untouched.
    expect(unmuteOnUserGesture(ready)).toBe(ready);
  });

  it("falls back to muted + tap-to-unmute only for NotAllowedError", () => {
    const ready = prepareAutoplayAudio(INITIAL_VIDEO_AUDIO);
    const blocked = recoverFromAutoplayRejection(ready, notAllowedError());
    expect(blocked.fallbackToMuted).toBe(true);
    expect(blocked.state).toEqual({
      muted: true,
      needsTapToUnmute: true,
      manualMute: false,
    });

    // Other failures (abort, decode error) never re-mute or show raw errors.
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(isAutoplayBlocked(aborted)).toBe(false);
    expect(recoverFromAutoplayRejection(ready, aborted)).toEqual({
      state: ready,
      fallbackToMuted: false,
    });
    expect(recoverFromAutoplayRejection(ready, new Error("boom")).fallbackToMuted).toBe(
      false,
    );
  });

  it("unmutes once from the fallback on the first gesture", () => {
    const ready = prepareAutoplayAudio(INITIAL_VIDEO_AUDIO);
    const fallback = recoverFromAutoplayRejection(
      ready,
      notAllowedError(),
    ).state;
    const unmuted = unmuteOnUserGesture(fallback);
    expect(unmuted).toEqual({
      muted: false,
      needsTapToUnmute: false,
      manualMute: false,
    });
    // Subsequent gestures must not toggle audio back off.
    expect(unmuteOnUserGesture(unmuted)).toBe(unmuted);
  });

  it("keeps an explicit manual mute muted across later gestures", () => {
    const ready = prepareAutoplayAudio(INITIAL_VIDEO_AUDIO);
    const manuallyMuted = toggleManualMute(ready);
    expect(manuallyMuted).toEqual({
      muted: true,
      needsTapToUnmute: false,
      manualMute: true,
    });
    expect(unmuteOnUserGesture(manuallyMuted)).toBe(manuallyMuted);
    expect(toggleManualMute(manuallyMuted)).toEqual({
      muted: false,
      needsTapToUnmute: false,
      manualMute: false,
    });
  });

  it("respects a manual mute made while the video was still loading", () => {
    const manuallyMuted = toggleManualMute(INITIAL_VIDEO_AUDIO);
    const ready = prepareAutoplayAudio(manuallyMuted);
    expect(ready.muted).toBe(true);
    expect(ready.manualMute).toBe(true);
    // Even a blocked response must not replace the user's explicit mute with
    // the tap-to-unmute fallback.
    const recovered = recoverFromAutoplayRejection(ready, notAllowedError());
    expect(recovered.fallbackToMuted).toBe(false);
    expect(recovered.state).toEqual(ready);
  });

  it("manual unmute from the fallback clears the badge and stays unmuted", () => {
    const fallback = recoverFromAutoplayRejection(
      prepareAutoplayAudio(INITIAL_VIDEO_AUDIO),
      notAllowedError(),
    ).state;
    const unmuted = toggleManualMute(fallback);
    expect(unmuted).toEqual({
      muted: false,
      needsTapToUnmute: false,
      manualMute: false,
    });
    expect(unmuteOnUserGesture(unmuted)).toBe(unmuted);
  });
});

describe("tap-to-unmute copy", () => {
  it("is translated and present in every locale", () => {
    expect(dictionaries.en["media.tapToUnmute"]).toBe("Tap to unmute");
    expect(dictionaries.cs["media.tapToUnmute"]).toBeTruthy();
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        dictionaries[locale]["media.tapToUnmute"]?.trim(),
        locale,
      ).toBeTruthy();
    }
  });
});
