import { describe, expect, it } from "vitest";

import {
  autoDownloadAllowed,
  CHAT_PHOTO_THUMB_WIDTH,
  chatPhotoThumbnailWidth,
  normalizeAutoDownload,
  shouldAutoLoadAvatar,
  shouldAutoLoadLinkPreview,
  shouldAutoLoadMedia,
  shouldSaveIncomingToDevice,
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
