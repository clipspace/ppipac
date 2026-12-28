import { describe, expect, it } from "vitest";

import {
  autoDownloadAllowed,
  CHAT_PHOTO_DATA_SAVER_WIDTH,
  CHAT_PHOTO_THUMB_WIDTH,
  chatPhotoThumbnailWidth,
  normalizeAutoDownload,
  shouldAutoLoadAvatar,
  shouldAutoLoadLinkPreview,
  shouldAutoLoadMedia,
  shouldSaveIncomingToDevice,
  shouldUpgradeThumbnail,
  thumbnailWidthFor,
} from "./data-saver";

describe("normalizeAutoDownload", () => {
  it("accepts only the documented policies and falls back to wifi", () => {
    expect(normalizeAutoDownload("never")).toBe("never");
    expect(normalizeAutoDownload("wifi")).toBe("wifi");
    expect(normalizeAutoDownload("always")).toBe("always");
    expect(normalizeAutoDownload("sometimes")).toBe("wifi");
    expect(normalizeAutoDownload(null)).toBe("wifi");
    expect(normalizeAutoDownload(true)).toBe("wifi");
  });
});

describe("autoDownloadAllowed", () => {
  it("honours never regardless of the connection", () => {
    for (const network of ["wifi", "ethernet", "cellular", "unknown"] as const) {
      expect(autoDownloadAllowed("never", network), network).toBe(false);
    }
  });

  it("allows only unmetered connections for wifi", () => {
    expect(autoDownloadAllowed("wifi", "wifi")).toBe(true);
    expect(autoDownloadAllowed("wifi", "ethernet")).toBe(true);
    for (const network of [
      "cellular",
      "vpn",
      "bluetooth",
      "other",
      "unknown",
      "offline",
    ] as const) {
      expect(autoDownloadAllowed("wifi", network), network).toBe(false);
    }
  });

  it("allows mobile data for always, but never while offline", () => {
    expect(autoDownloadAllowed("always", "cellular")).toBe(true);
    expect(autoDownloadAllowed("always", "unknown")).toBe(true);
    expect(autoDownloadAllowed("always", "offline")).toBe(false);
  });
});

describe("shouldAutoLoadAvatar", () => {
  it("always allows small profile photos regardless of policy or network", () => {
    for (const policy of ["never", "wifi", "always"] as const) {
      for (const network of [
        "wifi",
        "ethernet",
        "cellular",
        "vpn",
        "bluetooth",
        "other",
        "unknown",
        "offline",
      ] as const) {
        expect(
          shouldAutoLoadAvatar(policy, network),
          `${policy}/${network}`,
        ).toBe(true);
      }
    }
  });
});

describe("chatPhotoThumbnailWidth", () => {
  it("uses the sharp 1280 px preview on unmetered Wi-Fi and with always", () => {
    expect(
      chatPhotoThumbnailWidth({ policy: "wifi", network: "wifi" }),
    ).toBe(CHAT_PHOTO_THUMB_WIDTH);
    expect(
      chatPhotoThumbnailWidth({ policy: "wifi", network: "ethernet" }),
    ).toBe(CHAT_PHOTO_THUMB_WIDTH);
    expect(
      chatPhotoThumbnailWidth({ policy: "always", network: "cellular" }),
    ).toBe(CHAT_PHOTO_THUMB_WIDTH);
  });

  it("keeps the smaller 512 px thumb when data saving applies", () => {
    for (const [policy, network] of [
      ["wifi", "cellular"],
      ["wifi", "unknown"],
      ["wifi", "vpn"],
      ["wifi", "offline"],
      ["never", "wifi"],
      ["never", "cellular"],
    ] as const) {
      expect(
        chatPhotoThumbnailWidth({ policy, network }),
        `${policy}/${network}`,
      ).toBe(512);
    }
  });
});

describe("thumbnailWidthFor", () => {
  it("caps album tiles at 256/512 instead of requesting 1280", () => {
    expect(thumbnailWidthFor("album", 90, 2, false)).toBe(256);
    expect(thumbnailWidthFor("album", 140, 3, false)).toBe(512);
    expect(thumbnailWidthFor("album", 300, 3, false)).toBe(512);
  });

  it("buckets chat bubbles by rendered width and DPR using server widths only", () => {
    expect(thumbnailWidthFor("chat", 200, 2, false)).toBe(512);
    expect(thumbnailWidthFor("chat", 120, 2, false)).toBe(512);
    expect(thumbnailWidthFor("chat", 320, 3, false)).toBe(1280);
    expect(thumbnailWidthFor("chat", 260, 2, false)).toBe(512);
    for (const surface of ["chat", "album", "sticker"] as const) {
      for (const width of [40, 90, 140, 200, 260, 320, 500]) {
        for (const dpr of [1, 2, 3]) {
          for (const dataSaver of [false, true]) {
            expect(
              [128, 256, 512, 1280],
              `${surface}/${width}/${dpr}/${dataSaver}`,
            ).toContain(thumbnailWidthFor(surface, width, dpr, dataSaver));
          }
        }
      }
    }
  });

  it("keeps the 512 px data-saver cap on metered connections", () => {
    expect(thumbnailWidthFor("chat", 400, 3, true)).toBe(
      CHAT_PHOTO_DATA_SAVER_WIDTH,
    );
    expect(thumbnailWidthFor("album", 400, 3, true)).toBe(512);
    expect(thumbnailWidthFor("album", 90, 2, true)).toBe(256);
  });

  it("handles missing/invalid dimensions with a conservative default", () => {
    expect(thumbnailWidthFor("chat", 0, 0, false)).toBe(512);
    expect(thumbnailWidthFor("album", Number.NaN, 2, false)).toBe(512);
  });
});

describe("shouldUpgradeThumbnail", () => {
  it("does not swap a loaded 512 preview for 1280 after network resolves", () => {
    expect(
      shouldUpgradeThumbnail({ currentWidth: 512, nextWidth: 1280, loaded: true }),
    ).toBe(false);
  });

  it("keeps a loaded source even if the network budget changes", () => {
    expect(
      shouldUpgradeThumbnail({ currentWidth: 512, nextWidth: 1280, loaded: true }),
    ).toBe(false);
    expect(
      shouldUpgradeThumbnail({ currentWidth: 1280, nextWidth: 512, loaded: true }),
    ).toBe(false);
  });

  it("follows the latest budget while the image has not loaded yet", () => {
    expect(
      shouldUpgradeThumbnail({
        currentWidth: 512,
        nextWidth: 1280,
        loaded: false,
      }),
    ).toBe(true);
    expect(
      shouldUpgradeThumbnail({
        currentWidth: 1280,
        nextWidth: 512,
        loaded: false,
      }),
    ).toBe(true);
    expect(
      shouldUpgradeThumbnail({ currentWidth: 800, nextWidth: 800, loaded: false }),
    ).toBe(false);
  });

  it("accepts the first valid target when no width is set yet", () => {
    expect(
      shouldUpgradeThumbnail({ currentWidth: 0, nextWidth: 512, loaded: false }),
    ).toBe(true);
    expect(
      shouldUpgradeThumbnail({ currentWidth: 512, nextWidth: 0, loaded: false }),
    ).toBe(false);
  });
});

describe("shouldAutoLoadMedia", () => {
  it("requires a visible row for automatic loads, but always allows a tap", () => {
    expect(shouldAutoLoadMedia("wifi", "wifi", { visible: true })).toBe(true);
    expect(shouldAutoLoadMedia("wifi", "wifi", { visible: false })).toBe(false);
    expect(
      shouldAutoLoadMedia("wifi", "cellular", { visible: true, manual: true }),
    ).toBe(true);
    expect(
      shouldAutoLoadMedia("never", "wifi", { visible: true }),
    ).toBe(false);
  });
});

describe("shouldAutoLoadLinkPreview", () => {
  it("blocks automatic metadata fetches for never and metered wifi policy", () => {
    expect(
      shouldAutoLoadLinkPreview("never", "wifi", { visible: true }),
    ).toBe(false);
    expect(
      shouldAutoLoadLinkPreview("wifi", "cellular", { visible: true }),
    ).toBe(false);
    expect(
      shouldAutoLoadLinkPreview("wifi", "unknown", { visible: true }),
    ).toBe(false);
    expect(
      shouldAutoLoadLinkPreview("always", "cellular", { visible: true }),
    ).toBe(true);
  });

  it("waits for visibility, but an explicit tap bypasses the policy", () => {
    expect(
      shouldAutoLoadLinkPreview("wifi", "wifi", { visible: false }),
    ).toBe(false);
    expect(
      shouldAutoLoadLinkPreview("never", "wifi", {
        visible: true,
        manual: true,
      }),
    ).toBe(true);
    expect(
      shouldAutoLoadLinkPreview("wifi", "cellular", {
        visible: false,
        manual: true,
      }),
    ).toBe(true);
  });
});

describe("shouldSaveIncomingToDevice", () => {
  const incomingPhoto = {
    direction: "incoming",
    kind: "image",
    deleted: false,
    view_once: false,
    media: { kind: "image", view_once: false },
  };

  it("saves received photos and videos only when enabled", () => {
    expect(shouldSaveIncomingToDevice(true, incomingPhoto)).toBe(true);
    expect(
      shouldSaveIncomingToDevice(true, {
        ...incomingPhoto,
        kind: "video",
        media: { kind: "video" },
      }),
    ).toBe(true);
    expect(shouldSaveIncomingToDevice(false, incomingPhoto)).toBe(false);
  });

  it("never auto-saves outgoing, view-once, deleted or non-gallery media", () => {
    expect(
      shouldSaveIncomingToDevice(true, { ...incomingPhoto, direction: "outgoing" }),
    ).toBe(false);
    expect(
      shouldSaveIncomingToDevice(true, { ...incomingPhoto, view_once: true }),
    ).toBe(false);
    expect(
      shouldSaveIncomingToDevice(true, {
        ...incomingPhoto,
        media: { kind: "image", view_once: true },
      }),
    ).toBe(false);
    expect(
      shouldSaveIncomingToDevice(true, { ...incomingPhoto, deleted: true }),
    ).toBe(false);
    expect(
      shouldSaveIncomingToDevice(true, {
        ...incomingPhoto,
        kind: "document",
        media: { kind: "document" },
      }),
    ).toBe(false);
    expect(shouldSaveIncomingToDevice(true, null)).toBe(false);
  });
});
