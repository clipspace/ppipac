import { describe, expect, it } from "vitest";

import {
  mediaPreview,
  needsReveal,
  previewThumbnailAvailable,
  shouldBlurPreview,
  type MediaPreviewInput,
} from "./media-preview";

const unopened: MediaPreviewInput = {
  viewOnce: true,
  viewed: false,
  opened: false,
  revealed: false,
  keepViewOnce: false,
  thumbnailAvailable: true,
};

describe("mediaPreview", () => {
  it("keeps an unopened view-once photo as a plain placeholder", () => {
    // No bytes and no thumbnail are drawn before the tap, even when the server
    // has a thumbnail available.
    expect(mediaPreview(unopened)).toBe("placeholder");
    expect(mediaPreview({ ...unopened, thumbnailAvailable: false })).toBe(
      "placeholder",
    );
    expect(shouldBlurPreview(unopened)).toBe(false);
    expect(
      shouldBlurPreview({ ...unopened, thumbnailAvailable: false }),
    ).toBe(false);
  });

  it("stops showing the placeholder once the view is spent but not kept", () => {
    expect(mediaPreview({ ...unopened, opened: true })).toBe("consumed");
    expect(mediaPreview({ ...unopened, viewed: true })).toBe("consumed");
    expect(
      shouldBlurPreview({ ...unopened, viewed: true, opened: true }),
    ).toBe(false);
  });

  it("keeps the media viewable when the keep preference is on", () => {
    expect(
      mediaPreview({ ...unopened, viewed: true, keepViewOnce: true }),
    ).toBe("normal");
    expect(
      mediaPreview({ ...unopened, opened: true, keepViewOnce: true }),
    ).toBe("normal");
  });

  it("shows the revealed archived copy as media, not as a blur", () => {
    expect(mediaPreview({ ...unopened, revealed: true })).toBe("normal");
    expect(
      shouldBlurPreview({ ...unopened, revealed: true, keepViewOnce: true }),
    ).toBe(false);
  });

  it("leaves ordinary media exactly as it was", () => {
    expect(mediaPreview({ ...unopened, viewOnce: false })).toBe("normal");
    expect(
      mediaPreview({ ...unopened, viewOnce: false, thumbnailAvailable: false }),
    ).toBe("placeholder");
  });
});

describe("needsReveal", () => {
  it("asks for the archived copy only after the server recorded the view or an explicit reveal", () => {
    expect(needsReveal(unopened)).toBe(false);
    expect(needsReveal({ ...unopened, revealed: true })).toBe(true);
    expect(needsReveal({ ...unopened, viewed: true })).toBe(false);
    expect(needsReveal({ ...unopened, viewed: true, keepViewOnce: true })).toBe(
      true,
    );
    // Local `opened` alone must never turn the first open into a reveal.
    expect(needsReveal({ ...unopened, opened: true, keepViewOnce: true })).toBe(
      false,
    );
    expect(needsReveal({ ...unopened, viewOnce: false })).toBe(false);
  });
});

describe("previewThumbnailAvailable", () => {
  it("lets a sticker preview itself without a generated thumbnail", () => {
    expect(
      previewThumbnailAvailable(
        { kind: "sticker", thumbnail_available: false },
        false,
      ),
    ).toBe(true);
    // A view-once sticker still needs a real thumbnail before the tap.
    expect(
      previewThumbnailAvailable(
        { kind: "sticker", thumbnail_available: false },
        true,
      ),
    ).toBe(false);
  });

  it("keeps photos and videos on their generated thumbnail", () => {
    expect(
      previewThumbnailAvailable({ kind: "image", thumbnail_available: true }, false),
    ).toBe(true);
    expect(
      previewThumbnailAvailable({ kind: "image", thumbnail_available: false }, false),
    ).toBe(false);
    expect(
      previewThumbnailAvailable({ kind: "video", thumbnail_available: true }, true),
    ).toBe(true);
    expect(
      previewThumbnailAvailable({ kind: "video", thumbnail_available: false }, true),
    ).toBe(false);
  });
});

describe("view-once video waiting card -> open -> keep path", () => {
  it("hides preview until the tap, then allows a kept reveal and export", () => {
    const base = {
      viewOnce: true,
      viewed: false,
      opened: false,
      revealed: false,
      keepViewOnce: true,
      thumbnailAvailable: true,
    };
    // Waiting card: a video poster must not be drawn before the confirmed open.
    expect(mediaPreview(base)).toBe("placeholder");
    expect(needsReveal(base)).toBe(false);
    // After local open, the saved copy stays revealable without waiting for the
    // server's viewed_at broadcast.
    expect(mediaPreview({ ...base, opened: true })).toBe("normal");
    expect(needsReveal({ ...base, opened: true, viewed: true })).toBe(true);
    // With keep off the spent clip collapses to the consumed placeholder.
    expect(mediaPreview({ ...base, opened: true, keepViewOnce: false })).toBe(
      "consumed",
    );
  });
});
