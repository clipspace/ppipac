import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  os: "android",
  requestPermissionsAsync: vi.fn(),
  create: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.os;
    },
  },
}));

vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: mocks.requestPermissionsAsync,
  Asset: { create: mocks.create },
}));

import {
  autoSaveMediaKey,
  isAutoSavePermissionDenied,
  noteAutoSaveSetting,
  resetAutoSaveState,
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
  mocks.requestPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  mocks.create.mockReset().mockResolvedValue(undefined);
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
