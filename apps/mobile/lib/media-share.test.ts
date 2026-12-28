import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isAvailableAsync: vi.fn(),
  shareAsync: vi.fn(),
  openURL: vi.fn(),
  getContentUriAsync: vi.fn(),
  startActivityAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Linking: { openURL: mocks.openURL },
  Platform: { OS: "android" },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
}));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: mocks.isAvailableAsync,
  shareAsync: mocks.shareAsync,
}));
vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  getContentUriAsync: mocks.getContentUriAsync,
}));
vi.mock("expo-intent-launcher", () => ({
  startActivityAsync: mocks.startActivityAsync,
}));
vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: vi.fn(),
  Asset: { create: vi.fn() },
}));
vi.mock("./api", () => ({
  api: {
    mediaUri: (id: string) => `http://example.test/media/${id}`,
    mediaHeaders: () => ({ Authorization: "Bearer test" }),
  },
}));

import { shareFile } from "./media";

beforeEach(() => {
  mocks.isAvailableAsync.mockReset();
  mocks.shareAsync.mockReset();
  mocks.openURL.mockReset();
  mocks.getContentUriAsync.mockReset();
  mocks.startActivityAsync.mockReset();
});

describe("shareFile", () => {
  it("serializes concurrent expo-sharing calls to avoid SharingInProgressException", async () => {
    mocks.isAvailableAsync.mockResolvedValue(true);
    const events: string[] = [];
    let releaseFirst!: () => void;
    mocks.shareAsync
      .mockImplementationOnce(async () => {
        events.push("first:start");
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        events.push("first:end");
      })
      .mockImplementationOnce(async () => {
        events.push("second:start");
        events.push("second:end");
      });

    const first = shareFile("file:///cache/a.jpg", { dialogTitle: "Share" });
    const second = shareFile("file:///cache/b.jpg", { dialogTitle: "Share" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.shareAsync).toHaveBeenCalledTimes(1);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([
      "shared",
      "shared",
    ]);
    expect(mocks.shareAsync).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      "first:start",
      "first:end",
      "second:start",
      "second:end",
    ]);
  });

  it("uses an Android VIEW intent instead of Linking.openURL(file://) when sharing is unavailable", async () => {
    mocks.isAvailableAsync.mockResolvedValue(false);
    mocks.getContentUriAsync.mockResolvedValue("content://cache/a.jpg");
    mocks.startActivityAsync.mockResolvedValue(undefined);

    await expect(
      shareFile("file:///cache/a.jpg", {
        dialogTitle: "Share",
        mimeType: "image/jpeg",
      }),
    ).resolves.toBe("opened");
    expect(mocks.getContentUriAsync).toHaveBeenCalledWith("file:///cache/a.jpg");
    expect(mocks.startActivityAsync).toHaveBeenCalledWith(
      "android.intent.action.VIEW",
      {
        data: "content://cache/a.jpg",
        type: "image/jpeg",
        flags: 1,
      },
    );
    expect(mocks.openURL).not.toHaveBeenCalled();
  });

  it("throws a localized error when Android also has no viewer for the file", async () => {
    mocks.isAvailableAsync.mockResolvedValue(false);
    mocks.getContentUriAsync.mockResolvedValue("content://cache/a.bin");
    mocks.startActivityAsync.mockRejectedValue(new Error("no activity"));

    await expect(
      shareFile("file:///cache/a.bin", { dialogTitle: "Share" }),
    ).rejects.toThrow("The media could not be opened.");
    expect(mocks.openURL).not.toHaveBeenCalled();
  });
});
