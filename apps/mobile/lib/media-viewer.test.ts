import { describe, expect, it } from "vitest";

import {
  viewerChromeShouldAutoHide,
  viewerPinchEnabled,
  viewerSurfaceFor,
} from "./media-viewer";
import {
  dismissProgressFor,
  shouldDismissPhoto,
  SWIPE_DISMISS_DISTANCE,
  SWIPE_DISMISS_VELOCITY,
} from "./swipe-dismiss";

describe("viewerSurfaceFor", () => {
  it("hosts photos and stickers in the photo surface", () => {
    expect(viewerSurfaceFor("image", null)).toBe("photo");
    expect(viewerSurfaceFor("sticker", null)).toBe("photo");
  });

  it("hosts a video only once its bytes are local", () => {
    expect(viewerSurfaceFor("video", null)).toBeNull();
    expect(viewerSurfaceFor("video", "file:///cache/clip.mp4")).toBe("video");
  });

  it("never opens audio or documents in the media viewer", () => {
    expect(viewerSurfaceFor("audio", null)).toBeNull();
    expect(viewerSurfaceFor("document", null)).toBeNull();
    expect(viewerSurfaceFor(null, null)).toBeNull();
  });
});

describe("viewerChromeShouldAutoHide", () => {
  it("auto-hides a photo unless a screen reader is on", () => {
    expect(
      viewerChromeShouldAutoHide({
        isVideo: false,
        videoPlaying: false,
        screenReader: false,
      }),
    ).toBe(true);
    expect(
      viewerChromeShouldAutoHide({
        isVideo: false,
        videoPlaying: false,
        screenReader: true,
      }),
    ).toBe(false);
  });

  it("keeps a paused video's controls up and hides them only while playing", () => {
    expect(
      viewerChromeShouldAutoHide({
        isVideo: true,
        videoPlaying: false,
        screenReader: false,
      }),
    ).toBe(false);
    expect(
      viewerChromeShouldAutoHide({
        isVideo: true,
        videoPlaying: true,
        screenReader: false,
      }),
    ).toBe(true);
  });

  it("never auto-hides under a screen reader, even while a video plays", () => {
    expect(
      viewerChromeShouldAutoHide({
        isVideo: true,
        videoPlaying: true,
        screenReader: true,
      }),
    ).toBe(false);
  });
});

describe("viewerPinchEnabled", () => {
  it("keeps pinch for photos when the pref allows it", () => {
    expect(viewerPinchEnabled(false, true)).toBe(true);
    expect(viewerPinchEnabled(false, false)).toBe(false);
  });

  it("never enables pinch on a video", () => {
    expect(viewerPinchEnabled(true, true)).toBe(false);
  });
});

describe("viewer swipe-down thresholds", () => {
  it("shares the photo dismiss threshold with the video viewer", () => {
    expect(shouldDismissPhoto(SWIPE_DISMISS_DISTANCE, 0)).toBe(false);
    expect(shouldDismissPhoto(SWIPE_DISMISS_DISTANCE + 1, 0)).toBe(true);
    expect(
      shouldDismissPhoto(40, SWIPE_DISMISS_VELOCITY + 1),
    ).toBe(true);
    expect(dismissProgressFor(120)).toBe(0.5);
  });
});
