import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MediaRef } from "@ppipac/contracts";

const downloadMocks = vi.hoisted(() => ({
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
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
  isAvailableAsync: vi.fn(),
  shareAsync: vi.fn(),
}));
vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  getInfoAsync: downloadMocks.getInfoAsync,
  createDownloadResumable: downloadMocks.createDownloadResumable,
  deleteAsync: downloadMocks.deleteAsync,
  getContentUriAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  api: {
    mediaUri: (id: string) => `http://example.test/media/${id}`,
    mediaHeaders: () => ({ Authorization: "Bearer test" }),
  },
}));

import { downloadMedia } from "./media";

const video: MediaRef = {
  id: "media-1",
  kind: "video",
  mime_type: "video/mp4",
  file_name: "clip.mp4",
  size_bytes: 100,
  width: 640,
  height: 360,
  duration_ms: 1000,
  thumbnail_available: true,
};

describe("downloadMedia", () => {
  beforeEach(() => {
    downloadMocks.getInfoAsync.mockReset();
    downloadMocks.createDownloadResumable.mockReset();
    downloadMocks.deleteAsync.mockReset();
  });

  it("shares one in-flight download between the same cache target", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    let finish!: (result: { status: number; uri: string }) => void;
    let progress!: (p: {
      totalBytesWritten: number;
      totalBytesExpectedToWrite: number;
    }) => void;
    downloadMocks.createDownloadResumable.mockImplementation(
      (
        _uri: string,
        _target: string,
        _options: unknown,
        callback: typeof progress,
      ) => {
        progress = callback;
        return {
          downloadAsync: () =>
            new Promise<{ status: number; uri: string }>((resolve) => {
              finish = resolve;
            }),
        };
      },
    );

    const first: number[] = [];
    const second: number[] = [];
    const one = downloadMedia(video, {
      onProgress: (fraction) => first.push(fraction),
    });
    const two = downloadMedia(video, {
      onProgress: (fraction) => second.push(fraction),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(downloadMocks.createDownloadResumable).toHaveBeenCalledTimes(1);
    progress({
      totalBytesWritten: 50,
      totalBytesExpectedToWrite: 100,
    });
    expect(first.at(-1)).toBe(0.5);
    expect(second.at(-1)).toBe(0.5);
    finish({ status: 200, uri: "file:///cache/media-1-clip.mp4" });

    await expect(one).resolves.toBe("file:///cache/media-1-clip.mp4");
    await expect(two).resolves.toBe("file:///cache/media-1-clip.mp4");
    expect(first.at(-1)).toBe(1);
    expect(second.at(-1)).toBe(1);
  });

  it("forgets a failed download and deletes its partial file", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    downloadMocks.createDownloadResumable
      .mockImplementationOnce(() => ({
        downloadAsync: () => Promise.resolve(undefined),
      }))
      .mockImplementationOnce(() => ({
        downloadAsync: () =>
          Promise.resolve({ status: 200, uri: "file:///cache/retry.mp4" }),
      }));

    await expect(downloadMedia(video)).rejects.toThrow(
      "The download was interrupted.",
    );
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/media-1-clip.mp4",
      { idempotent: true },
    );
    await expect(downloadMedia(video)).resolves.toBe("file:///cache/retry.mp4");
    expect(downloadMocks.createDownloadResumable).toHaveBeenCalledTimes(2);
  });

  it("does not trust a target whose partial cleanup failed", async () => {
    downloadMocks.getInfoAsync.mockResolvedValueOnce({ exists: false });
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: true });
    downloadMocks.createDownloadResumable.mockImplementationOnce(() => ({
      downloadAsync: () => Promise.resolve(undefined),
    }));
    downloadMocks.deleteAsync.mockRejectedValue(new Error("still locked"));

    await expect(downloadMedia(video)).rejects.toThrow(
      "The download was interrupted.",
    );
    await expect(downloadMedia(video)).rejects.toThrow("still locked");
    // The second call suspected the stale target and deleted it before ever
    // asking getInfoAsync whether it was a valid cached file.
    expect(downloadMocks.getInfoAsync).toHaveBeenCalledTimes(1);
    expect(downloadMocks.createDownloadResumable).toHaveBeenCalledTimes(1);
  });

  it("deletes the target when the server rejects the download", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    downloadMocks.createDownloadResumable.mockImplementation(() => ({
      downloadAsync: () => Promise.resolve({ status: 410, uri: "file:///cache/media-1-clip.mp4" }),
    }));

    await expect(downloadMedia(video)).rejects.toThrow(
      "This view-once media has already been opened.",
    );
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/media-1-clip.mp4",
      { idempotent: true },
    );
  });

  it("returns an already cached file without another network download", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: true });
    const progress: number[] = [];

    await expect(
      downloadMedia(video, { onProgress: (fraction) => progress.push(fraction) }),
    ).resolves.toBe("file:///cache/media-1-clip.mp4");
    expect(downloadMocks.createDownloadResumable).not.toHaveBeenCalled();
    expect(progress).toEqual([1]);
  });
});
