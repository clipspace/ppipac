import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  os: "android",
  version: undefined as number | undefined,
  requestPermissionsAsync: vi.fn(),
  create: vi.fn(),
  openSettings: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.os;
    },
    get Version() {
      return mocks.version;
    },
  },
  Linking: {
    openSettings: mocks.openSettings,
  },
}));

vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: mocks.requestPermissionsAsync,
  Asset: { create: mocks.create },
}));

import {
  autoSaveMediaKey,
  ensureGalleryPermission,
  galleryPermissionRequired,
  isAutoSavePermissionDenied,
  isGalleryPermissionGranted,
  noteAutoSaveSetting,
  openGallerySettings,
  resetAutoSaveState,
  resetGalleryPermission,
  saveFileToGallery,
  saveIncomingMediaToDevice,
  shouldPrepareAutoSave,
} from "./auto-save";

const incomingPhoto = {
  id: "m1",
  direction: "incoming",
  kind: "image",
  deleted: false,
  view_once: false,
  media: { id: "media-1", kind: "image", view_once: false },
};

beforeEach(() => {
  resetAutoSaveState();
  mocks.os = "android";
  mocks.version = undefined;
  mocks.requestPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  mocks.create.mockReset().mockResolvedValue(undefined);
  mocks.openSettings.mockReset().mockResolvedValue(undefined);
});

describe("autoSaveMediaKey", () => {
  it("prefers the message id and falls back to the media id", () => {
    expect(autoSaveMediaKey({ id: "m1" }, { id: "media-1" })).toBe("m1");
    expect(autoSaveMediaKey({ id: null }, { id: "media-1" })).toBe("media-1");
    expect(autoSaveMediaKey({}, { id: "media-1" })).toBe("media-1");
    expect(autoSaveMediaKey({}, {})).toBeNull();
  });
});

describe("shouldPrepareAutoSave", () => {
  it("only prepares received gallery media when enabled on a phone", () => {
    expect(
      shouldPrepareAutoSave(true, incomingPhoto, incomingPhoto.media),
    ).toBe(true);
    expect(
      shouldPrepareAutoSave(false, incomingPhoto, incomingPhoto.media),
    ).toBe(false);
    expect(
      shouldPrepareAutoSave(
        true,
        { ...incomingPhoto, direction: "outgoing" },
        incomingPhoto.media,
      ),
    ).toBe(false);
    expect(
      shouldPrepareAutoSave(
        true,
        { ...incomingPhoto, view_once: true },
        incomingPhoto.media,
      ),
    ).toBe(false);
    mocks.os = "web";
    expect(
      shouldPrepareAutoSave(true, incomingPhoto, incomingPhoto.media),
    ).toBe(false);
  });
});

describe("shared gallery permission and explicit save", () => {
  it("reads structured media-library permission fields", () => {
    expect(isGalleryPermissionGranted({ granted: true })).toBe(true);
    expect(isGalleryPermissionGranted({ granted: false })).toBe(false);
    expect(isGalleryPermissionGranted({ status: "granted" })).toBe(true);
    expect(
      isGalleryPermissionGranted({ accessPrivileges: "limited" }),
    ).toBe(true);
    expect(isGalleryPermissionGranted({ status: "denied" })).toBe(false);
    expect(isGalleryPermissionGranted(null)).toBe(false);
  });

  it("asks once, remembers denial and retries after a reset", async () => {
    mocks.requestPermissionsAsync.mockResolvedValue({
      granted: false,
      status: "denied",
      canAskAgain: false,
    });
    expect(await ensureGalleryPermission()).toBe(false);
    expect(await ensureGalleryPermission()).toBe(false);
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);

    resetGalleryPermission();
    mocks.requestPermissionsAsync.mockResolvedValue({
      granted: true,
      status: "granted",
    });
    expect(await saveFileToGallery("file:///cache/p.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenCalledWith("file:///cache/p.jpg");
  });

  it("returns unavailable without touching permission when the module is absent", async () => {
    mocks.os = "web";
    expect(await saveFileToGallery("file:///cache/p.jpg")).toBe("unavailable");
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("saveIncomingMediaToDevice", () => {
  it("requests permission once and saves a message only once across calls", async () => {
    const first = saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: true,
    });
    const second = saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: true,
    });
    expect(second).toBe(first);
    await first;

    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledWith(true);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith("file:///cache/photo.jpg");

    // A remount/viewer reopen hands the same message again: no duplicate copy.
    await saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: true,
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(
      shouldPrepareAutoSave(true, incomingPhoto, incomingPhoto.media),
    ).toBe(false);
  });

  it("skips outgoing/view-once/disabled media without asking for permission", async () => {
    await saveIncomingMediaToDevice({
      message: { ...incomingPhoto, direction: "outgoing" },
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: true,
    });
    await saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: false,
    });
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("remembers a denied permission until the setting is toggled", async () => {
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: false });
    await saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/one.jpg",
      enabled: true,
    });
    expect(isAutoSavePermissionDenied()).toBe(true);
    expect(mocks.create).not.toHaveBeenCalled();

    const later = {
      ...incomingPhoto,
      id: "m2",
      media: { id: "media-2", kind: "video", view_once: false },
    };
    expect(shouldPrepareAutoSave(true, later, later.media)).toBe(false);
    await saveIncomingMediaToDevice({
      message: later,
      media: later.media,
      uri: "file:///cache/two.mp4",
      enabled: true,
    });
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocks.create).not.toHaveBeenCalled();

    noteAutoSaveSetting(false);
    noteAutoSaveSetting(true);
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: true });
    expect(shouldPrepareAutoSave(true, later, later.media)).toBe(true);
    await saveIncomingMediaToDevice({
      message: later,
      media: later.media,
      uri: "file:///cache/two.mp4",
      enabled: true,
    });
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});

describe("Android MediaStore permission gate and explicit-save dedupe", () => {
  it("skips the runtime prompt only on Android 11+ where AssetModernFactory writes without one", async () => {
    mocks.version = 30;
    expect(galleryPermissionRequired()).toBe(false);
    expect(await ensureGalleryPermission()).toBe(true);
    expect(await saveFileToGallery("file:///cache/android11.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith("file:///cache/android11.jpg");

    mocks.version = 31;
    resetAutoSaveState();
    expect(await saveFileToGallery("file:///cache/android12.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("still asks for permission on Android 10 (API 29) and older", async () => {
    // AssetLegacyFactory calls requireWritePermissions() below API 30.
    mocks.version = 29;
    expect(galleryPermissionRequired()).toBe(true);
    expect(await saveFileToGallery("file:///cache/android10.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);

    mocks.version = 28;
    resetAutoSaveState();
    expect(galleryPermissionRequired()).toBe(true);
    expect(await saveFileToGallery("file:///cache/old.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  it("keeps the permission prompt on iOS", async () => {
    mocks.os = "ios";
    mocks.version = undefined;
    resetAutoSaveState();
    expect(galleryPermissionRequired()).toBe(true);
    expect(await saveFileToGallery("file:///cache/ios.jpg")).toBe("saved");
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("retries a background denial on an explicit Save tap instead of staying denied", async () => {
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: false });
    await saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/one.jpg",
      enabled: true,
    });
    expect(isAutoSavePermissionDenied()).toBe(true);
    expect(mocks.create).not.toHaveBeenCalled();

    mocks.requestPermissionsAsync.mockResolvedValue({ granted: true });
    expect(
      await saveFileToGallery("file:///cache/one.jpg", { retryDenied: true }),
    ).toBe("saved");
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("dedupes an explicit Save against an already auto-saved message", async () => {
    await saveIncomingMediaToDevice({
      message: incomingPhoto,
      media: incomingPhoto.media,
      uri: "file:///cache/photo.jpg",
      enabled: true,
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);

    expect(
      await saveFileToGallery("file:///cache/photo.jpg", { key: "m1" }),
    ).toBe("saved");
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("falls back to Android VIEW when the kit has no gallery module and permission is skipped", async () => {
    mocks.version = 34;
    expect(await saveFileToGallery("file:///cache/x.jpg")).toBe("saved");
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("opens system settings through the shared helper", async () => {
    await openGallerySettings();
    expect(mocks.openSettings).toHaveBeenCalledTimes(1);
  });
});
