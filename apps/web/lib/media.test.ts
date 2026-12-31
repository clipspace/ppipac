import { describe, expect, it } from "vitest";

import {
  extensionForMime,
  formatMediaSize,
  isInternalMediaErrorMessage,
  isPlaceholderMedia,
  jpegFileName,
  kindForMime,
  mediaErrorMessage,
  mediaFileCardCopy,
  mediaKindForFile,
  mediaPreview,
  mediaViewOnceState,
  needsReveal,
  previewThumbnailAvailable,
  resolveDownloadFileName,
  sanitizeMediaIdForCache,
  shouldBlurPreview,
} from "./media";
import { dictionaries, SUPPORTED_LOCALES } from "./i18n/locales";

describe("mime and kind classification", () => {
  it("matches mobile kindForMime and file classification", () => {
    expect(kindForMime("image/png")).toBe("image");
    expect(kindForMime("VIDEO/MP4")).toBe("video");
    expect(kindForMime("audio/ogg")).toBe("audio");
    expect(kindForMime("application/pdf")).toBe("document");
    expect(kindForMime("")).toBe("document");
    expect(kindForMime(null)).toBe("document");
    expect(
      mediaKindForFile(new File(["x"], "a.jpg", { type: "image/jpeg" })),
    ).toBe("image");
    expect(mediaKindForFile(new File(["x"], "a.bin"))).toBe("document");
  });
});

describe("download and upload names", () => {
  it("derives a real extension when file_name is missing or generic", () => {
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: null,
        mime_type: "image/jpeg",
      }),
    ).toBe("media-1.jpg");
    expect(
      resolveDownloadFileName({
        id: "media-2",
        file_name: "file",
        mime_type: "video/mp4",
      }),
    ).toBe("media-2.mp4");
    expect(
      resolveDownloadFileName({
        id: "media-3",
        file_name: "file.unknown",
        mime_type: "image/webp",
      }),
    ).toBe("media-3.webp");
  });

  it("keeps trusted names and strips path separators", () => {
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: "../../etc/passwd.jpg",
        mime_type: "image/jpeg",
      }),
    ).toBe("passwd.jpg");
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: "photo.PNG",
        mime_type: "image/png",
      }),
    ).toBe("photo.PNG");
  });

  it("maps common mime types and sanitizes media ids for cache paths", () => {
    expect(extensionForMime("image/jpeg")).toBe("jpg");
    expect(extensionForMime("video/quicktime")).toBe("mov");
    expect(extensionForMime("audio/mpeg")).toBe("mp3");
    expect(extensionForMime("application/pdf")).toBe("pdf");
    expect(extensionForMime("")).toBe("bin");
    expect(sanitizeMediaIdForCache("notification-media:123")).toBe(
      "notification-media_123",
    );
    expect(sanitizeMediaIdForCache("..")).toBe("media");
  });

  it("renames converted uploads to .jpg without losing the stem", () => {
    expect(jpegFileName("photo.heic")).toBe("photo.jpg");
    expect(jpegFileName("dir/photo.png")).toBe("photo.jpg");
    expect(jpegFileName("")).toBe("photo.jpg");
  });
});

describe("placeholder media detection", () => {
  it("treats missing or notification-seeded ids as non-requestable", () => {
    expect(isPlaceholderMedia(null)).toBe(true);
    expect(isPlaceholderMedia({ id: "" })).toBe(true);
    expect(isPlaceholderMedia({ id: "notification-media:abc" })).toBe(true);
    expect(isPlaceholderMedia({ id: "media-1" })).toBe(false);
  });

  it("uses neutral loading copy instead of asking the user to refresh", () => {
    expect(dictionaries.en["media.notificationPlaceholder"]).toBe(
      "Loading attachment…",
    );
    expect(dictionaries.cs["media.notificationPlaceholder"]).toBe(
      "Načítám přílohu…",
    );
    for (const locale of SUPPORTED_LOCALES) {
      const copy = dictionaries[locale]["media.notificationPlaceholder"] ?? "";
      expect(copy.trim(), locale).toBeTruthy();
      expect(copy, locale).not.toMatch(/refresh|aktualizaci chatu/i);
    }
  });
});

describe("size formatting and file card copy", () => {
  it("hides 0 B and invalid sizes", () => {
    expect(formatMediaSize(0)).toBe("");
    expect(formatMediaSize(-1)).toBe("");
    expect(formatMediaSize(Number.NaN)).toBe("");
    expect(formatMediaSize(512)).toBe("512 B");
    expect(formatMediaSize(2048)).toBe("2.0 KB");
  });

  it("never duplicates the kind label and includes duration when known", () => {
    expect(
      mediaFileCardCopy(
        { kind: "video", file_name: null, size_bytes: 0, duration_ms: null },
        "Video",
      ),
    ).toEqual({ title: "Video", subtitle: "" });
    expect(
      mediaFileCardCopy(
        { kind: "video", file_name: null, size_bytes: 0, duration_ms: 4200 },
        "Video",
      ),
    ).toEqual({ title: "Video", subtitle: "0:04" });
    expect(
      mediaFileCardCopy(
        {
          kind: "document",
          file_name: "notes.pdf",
          size_bytes: 2048,
          duration_ms: null,
        },
        "Document",
      ),
    ).toEqual({ title: "notes.pdf", subtitle: "Document · 2.0 KB" });
  });
});

describe("thumbnail and preview policy", () => {
  it("lets stickers use their own image as the preview", () => {
    expect(
      previewThumbnailAvailable(
        { kind: "sticker", thumbnail_available: false },
        false,
      ),
    ).toBe(true);
    expect(
      previewThumbnailAvailable(
        { kind: "sticker", thumbnail_available: false },
        true,
      ),
    ).toBe(false);
    expect(
      previewThumbnailAvailable(
        { kind: "image", thumbnail_available: false },
        false,
      ),
    ).toBe(false);
  });

  it("never previews unopened view-once media", () => {
    const base = {
      viewOnce: true,
      viewed: false,
      opened: false,
      revealed: false,
      keepViewOnce: true,
      thumbnailAvailable: true,
    };
    expect(mediaPreview(base)).toBe("placeholder");
    expect(shouldBlurPreview(base)).toBe(false);
    expect(
      mediaPreview({ ...base, viewed: true, opened: true }),
    ).toBe("normal");
    expect(
      mediaPreview({
        ...base,
        viewed: true,
        opened: true,
        keepViewOnce: false,
      }),
    ).toBe("consumed");
    expect(mediaPreview({ ...base, revealed: true })).toBe("normal");
    expect(
      mediaPreview({ ...base, viewOnce: false, thumbnailAvailable: false }),
    ).toBe("placeholder");
  });

  it("requires reveal only for kept opened view-once media", () => {
    expect(
      needsReveal({
        viewOnce: true,
        viewed: true,
        opened: true,
        revealed: false,
        keepViewOnce: true,
      }),
    ).toBe(true);
    expect(
      needsReveal({
        viewOnce: true,
        viewed: false,
        opened: true,
        revealed: false,
        keepViewOnce: true,
      }),
    ).toBe(false);
    expect(
      needsReveal({
        viewOnce: false,
        viewed: false,
        opened: false,
        revealed: true,
        keepViewOnce: false,
      }),
    ).toBe(true);
  });
});

describe("media view-once state table", () => {
  const base = {
    viewOnce: true,
    viewed: false,
    opened: false,
    revealed: false,
    keepViewOnce: true,
    thumbnailAvailable: true,
  };

  it("auto-loads and allows the viewer for kept already-opened view-once", () => {
    const kept = mediaViewOnceState({ ...base, viewed: true });
    expect(kept).toMatchObject({
      preview: "normal",
      consumed: false,
      waitingToOpen: false,
      revealArchived: true,
      canAutoLoad: true,
      canEnterViewer: true,
      exportable: true,
    });
    expect(mediaViewOnceState({ ...base, viewed: true, thumbnailAvailable: false }))
      .toMatchObject({
        preview: "placeholder",
        consumed: false,
        canAutoLoad: true,
        canEnterViewer: true,
        revealArchived: true,
      });
  });

  it("blocks unopened view-once from auto-load, viewer, reveal and export", () => {
    const waiting = mediaViewOnceState(base);
    expect(waiting).toMatchObject({
      preview: "placeholder",
      consumed: false,
      waitingToOpen: true,
      revealArchived: false,
      canAutoLoad: false,
      canEnterViewer: false,
      exportable: false,
    });
    expect(
      mediaViewOnceState({ ...base, keepViewOnce: false }),
    ).toMatchObject({
      waitingToOpen: true,
      canAutoLoad: false,
      exportable: false,
    });
  });

  it("locks consumed view-once even when the local session just opened it", () => {
    const consumed = mediaViewOnceState({
      ...base,
      keepViewOnce: false,
      opened: true,
      viewed: true,
    });
    expect(consumed).toMatchObject({
      preview: "consumed",
      consumed: true,
      waitingToOpen: false,
      revealArchived: false,
      canAutoLoad: false,
      canEnterViewer: false,
      exportable: false,
    });
    expect(
      mediaViewOnceState({ ...base, keepViewOnce: false, viewed: true }),
    ).toMatchObject({ consumed: true, exportable: false });
  });

  it("keeps explicit reveals and deleted archived copies exportable", () => {
    expect(
      mediaViewOnceState({
        ...base,
        revealed: true,
        keepViewOnce: false,
        viewed: true,
      }),
    ).toMatchObject({
      consumed: false,
      revealArchived: true,
      canAutoLoad: true,
      canEnterViewer: true,
      exportable: true,
    });
    expect(
      mediaViewOnceState({
        ...base,
        archivedCopy: true,
        viewed: true,
        keepViewOnce: false,
      }),
    ).toMatchObject({
      consumed: false,
      waitingToOpen: false,
      revealArchived: true,
      exportable: true,
    });
  });

  it("never locks ordinary media", () => {
    expect(
      mediaViewOnceState({ ...base, viewOnce: false, keepViewOnce: false }),
    ).toMatchObject({
      preview: "normal",
      consumed: false,
      waitingToOpen: false,
      canAutoLoad: true,
      canEnterViewer: true,
      exportable: true,
    });
  });
});

describe("friendly media errors", () => {
  it("hides raw Expo, Java, path and stack errors", () => {
    const raw =
      "Call to function 'ExponentFileSystem.getInfoAsync' has been rejected. → Caused by: java.io.IOException: Location '/data/user/0/dev.ppipac/cache/x.mp4' isn't readable.";
    expect(isInternalMediaErrorMessage(raw)).toBe(true);
    expect(mediaErrorMessage(new Error(raw), "video")).toBe(
      "The video could not be loaded.",
    );
    expect(
      mediaErrorMessage(new Error("ENOENT: no such file"), "download"),
    ).toBe("The download failed. Try again.");
    expect(
      mediaErrorMessage(new Error("TypeError: Network request failed"), "image"),
    ).toBe("The media could not be loaded.");
  });

  it("keeps already-friendly errors", () => {
    expect(
      mediaErrorMessage(new Error("The media is gone from the server."), "video"),
    ).toBe("The media is gone from the server.");
    expect(mediaErrorMessage("", "open")).toBe(
      "The media could not be opened.",
    );
  });
});
