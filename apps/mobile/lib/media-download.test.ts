import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MediaRef } from "@ppipac/contracts";

const downloadMocks = vi.hoisted(() => ({
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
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
  makeDirectoryAsync: downloadMocks.makeDirectoryAsync,
  getContentUriAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  api: {
    mediaUri: (id: string) => `http://example.test/media/${id}`,
    mediaHeaders: () => ({ Authorization: "Bearer test" }),
  },
}));

import {
  discardMediaDownload,
  downloadMedia,
  extensionForMime,
  isPlaceholderMedia,
  mediaErrorMessage,
  mediaFileCardCopy,
  purgeMediaCache,
  resolveDownloadFileName,
  sanitizeMediaIdForCache,
} from "./media";
import { dictionaries, loadDictionary, setActiveLocale } from "./i18n/locales";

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
    downloadMocks.makeDirectoryAsync.mockReset();
    downloadMocks.makeDirectoryAsync.mockResolvedValue(undefined);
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
    finish({ status: 200, uri: "file:///cache/ppipac-media/media-1-clip.mp4" });

    await expect(one).resolves.toBe("file:///cache/ppipac-media/media-1-clip.mp4");
    await expect(two).resolves.toBe("file:///cache/ppipac-media/media-1-clip.mp4");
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
          Promise.resolve({ status: 200, uri: "file:///cache/ppipac-media/retry.mp4" }),
      }));

    await expect(downloadMedia(video)).rejects.toThrow(
      "The download was interrupted.",
    );
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/ppipac-media/media-1-clip.mp4",
      { idempotent: true },
    );
    await expect(downloadMedia(video)).resolves.toBe("file:///cache/ppipac-media/retry.mp4");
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
      downloadAsync: () => Promise.resolve({ status: 410, uri: "file:///cache/ppipac-media/media-1-clip.mp4" }),
    }));

    await expect(downloadMedia(video)).rejects.toThrow(
      "This view-once media has already been opened.",
    );
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/ppipac-media/media-1-clip.mp4",
      { idempotent: true },
    );
  });

  it("returns an already cached file without another network download", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: true });
    const progress: number[] = [];

    await expect(
      downloadMedia(video, { onProgress: (fraction) => progress.push(fraction) }),
    ).resolves.toBe("file:///cache/ppipac-media/media-1-clip.mp4");
    expect(downloadMocks.createDownloadResumable).not.toHaveBeenCalled();
    expect(progress).toEqual([1]);
  });

  it("uses unique one-shot paths for open=1 and never shares them with reveal", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    const targets: string[] = [];
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, target: string) => {
        targets.push(target);
        return {
          downloadAsync: async () => ({ status: 200, uri: target }),
        };
      },
    );

    const [firstOpen, secondOpen, revealed] = await Promise.all([
      downloadMedia(video, { open: true }),
      downloadMedia(video, { open: true }),
      downloadMedia(video, { reveal: true }),
    ]);

    expect(firstOpen).not.toBe(secondOpen);
    expect(new Set([firstOpen, secondOpen, revealed]).size).toBe(3);
    expect(firstOpen.startsWith("file:///cache/ppipac-once/")).toBe(true);
    expect(secondOpen.startsWith("file:///cache/ppipac-once/")).toBe(true);
    expect(revealed).toBe("file:///cache/ppipac-media/media-1-clip.mp4");
    expect(targets).toHaveLength(3);
    expect(targets.filter((t) => t.startsWith("file:///cache/ppipac-once/"))).toHaveLength(2);
    expect(targets).toContain("file:///cache/ppipac-media/media-1-clip.mp4");
  });

  it("does not let open=1 hit an existing shared cache entry", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: true });
    const targets: string[] = [];
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, target: string) => {
        targets.push(target);
        return {
          downloadAsync: async () => ({ status: 200, uri: target }),
        };
      },
    );

    const open = await downloadMedia(video, { open: true });
    expect(open.startsWith("file:///cache/ppipac-once/")).toBe(true);
    expect(open).not.toContain("ppipac-media");
    expect(downloadMocks.getInfoAsync).not.toHaveBeenCalled();
    expect(targets).toEqual([open]);
  });

  it("deletes a one-shot temp file when the view-once download fails", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    let target = "";
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, nextTarget: string) => {
        target = nextTarget;
        return {
          downloadAsync: async () => ({ status: 410, uri: nextTarget }),
        };
      },
    );

    await expect(downloadMedia(video, { open: true })).rejects.toThrow(
      "This view-once media has already been opened.",
    );
    expect(target.startsWith("file:///cache/ppipac-once/")).toBe(true);
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(target, {
      idempotent: true,
    });
  });

  it("discards only one-shot files and purges both media cache dirs on logout", async () => {
    downloadMocks.deleteAsync.mockResolvedValue(undefined);
    await discardMediaDownload("file:///cache/ppipac-once/once-file.mp4");
    await discardMediaDownload("file:///cache/ppipac-media/shared.mp4");
    expect(downloadMocks.deleteAsync).toHaveBeenCalledTimes(1);
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/ppipac-once/once-file.mp4",
      { idempotent: true },
    );

    downloadMocks.deleteAsync.mockReset();
    downloadMocks.deleteAsync.mockResolvedValue(undefined);
    await purgeMediaCache();
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/ppipac-media/",
      { idempotent: true },
    );
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(
      "file:///cache/ppipac-once/",
      { idempotent: true },
    );
  });
});

describe("resolveDownloadFileName and extensions", () => {
  it("replaces a null, empty, generic or extensionless file_name with id+ext", () => {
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
        file_name: "   ",
        mime_type: "image/png",
      }),
    ).toBe("media-3.png");
    expect(
      resolveDownloadFileName({
        id: "media-4",
        file_name: "no-extension",
        mime_type: "image/webp",
      }),
    ).toBe("media-4.webp");
    expect(
      resolveDownloadFileName({
        id: "media-5",
        file_name: "file.unknownext",
        mime_type: "video/quicktime",
      }),
    ).toBe("media-5.mov");
  });

  it("keeps a real file name with a known extension", () => {
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: "clip.mp4",
        mime_type: "video/mp4",
      }),
    ).toBe("clip.mp4");
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: "photo.PNG",
        mime_type: "image/png",
      }),
    ).toBe("photo.PNG");
    expect(
      resolveDownloadFileName({
        id: "media-1",
        file_name: "../../etc/passwd.jpg",
        mime_type: "image/jpeg",
      }),
    ).toBe("passwd.jpg");
  });

  it("maps common media and document MIME types to real extensions", () => {
    expect(extensionForMime("image/jpeg")).toBe("jpg");
    expect(extensionForMime("image/png")).toBe("png");
    expect(extensionForMime("image/gif")).toBe("gif");
    expect(extensionForMime("image/webp")).toBe("webp");
    expect(extensionForMime("image/heic")).toBe("heic");
    expect(extensionForMime("image/heif")).toBe("heif");
    expect(extensionForMime("video/mp4")).toBe("mp4");
    expect(extensionForMime("video/quicktime")).toBe("mov");
    expect(extensionForMime("video/webm")).toBe("webm");
    expect(extensionForMime("video/3gpp")).toBe("3gp");
    expect(extensionForMime("video/3gpp2")).toBe("3g2");
    expect(extensionForMime("audio/ogg")).toBe("ogg");
    expect(extensionForMime("audio/opus")).toBe("opus");
    expect(extensionForMime("audio/mp4")).toBe("m4a");
    expect(extensionForMime("audio/mpeg")).toBe("mp3");
    expect(extensionForMime("audio/wav")).toBe("wav");
    expect(extensionForMime("audio/aac")).toBe("aac");
    expect(extensionForMime("application/pdf")).toBe("pdf");
    expect(extensionForMime("application/octet-stream")).toBe("bin");
  });

  it("downloads a null-named WhatsApp video to a cache path with a real extension", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    let target = "";
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, nextTarget: string) => {
        target = nextTarget;
        return {
          downloadAsync: async () => ({ status: 200, uri: nextTarget }),
        };
      },
    );
    await downloadMedia({
      ...video,
      id: "media-9",
      file_name: null,
      mime_type: "video/mp4",
    });
    expect(target).toBe("file:///cache/ppipac-media/media-9.mp4");

    const generic = await downloadMedia({
      ...video,
      id: "media-10",
      kind: "image",
      file_name: "file",
      mime_type: "image/jpeg",
    });
    expect(generic).toBe("file:///cache/ppipac-media/media-10.jpg");
  });
});


describe("cache path and file system safety", () => {
  beforeEach(() => {
    downloadMocks.getInfoAsync.mockReset();
    downloadMocks.createDownloadResumable.mockReset();
    downloadMocks.deleteAsync.mockReset();
    downloadMocks.makeDirectoryAsync.mockReset();
    downloadMocks.makeDirectoryAsync.mockResolvedValue(undefined);
    downloadMocks.deleteAsync.mockResolvedValue(undefined);
    setActiveLocale("en");
  });

  it("sanitizes media ids so a colon never reaches the path or duplicates the prefix", () => {
    const uuid = "ca7d2498-2b3e-44ff-bea3-7f2950061c66";
    expect(sanitizeMediaIdForCache(uuid)).toBe(uuid);
    expect(sanitizeMediaIdForCache(`notification-media:${uuid}`)).toBe(
      `notification-media_${uuid}`,
    );
    expect(sanitizeMediaIdForCache("media:1")).not.toContain(":");
    expect(
      resolveDownloadFileName({
        id: `notification-media:${uuid}`,
        file_name: null,
        mime_type: "video/mp4",
      }),
    ).toBe(`notification-media_${uuid}.mp4`);
    expect(isPlaceholderMedia({ id: "" })).toBe(true);
    expect(isPlaceholderMedia({ id: `notification-media:${uuid}` })).toBe(true);
    expect(isPlaceholderMedia({ id: uuid })).toBe(false);
  });

  it("downloads a colon id to a single clean cache prefix", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    let target = "";
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, nextTarget: string) => {
        target = nextTarget;
        return {
          downloadAsync: async () => ({ status: 200, uri: nextTarget }),
        };
      },
    );
    await downloadMedia({ ...video, id: "media:1", file_name: null });
    expect(target).toBe("file:///cache/ppipac-media/media_1.mp4");
    expect(target.split("/").pop()).toBe("media_1.mp4");
  });

  it("treats a rejected getInfoAsync as a cache miss, deletes the stale path and re-downloads", async () => {
    downloadMocks.getInfoAsync.mockRejectedValueOnce(
      new Error(
        "Call to function 'ExponentFileSystem.getInfoAsync' has been rejected. → Caused by: java.io.IOException: Location '/data/user/0/dev.ppipac.mobile/cache/ppipac-media/media-1-clip.mp4' isn't readable.",
      ),
    );
    let target = "";
    downloadMocks.createDownloadResumable.mockImplementation(
      (uri: string, nextTarget: string) => {
        target = nextTarget;
        return {
          downloadAsync: async () => ({ status: 200, uri: nextTarget }),
        };
      },
    );
    const result = await downloadMedia(video);
    expect(result).toBe(target);
    expect(target).toBe("file:///cache/ppipac-media/media-1-clip.mp4");
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(target, {
      idempotent: true,
    });
    expect(downloadMocks.createDownloadResumable).toHaveBeenCalledTimes(1);
    expect(
      (downloadMocks.createDownloadResumable.mock.calls[0] as unknown[])[0],
    ).toBe("http://example.test/media/media-1");
  });

  it("re-downloads when getInfoAsync reports an existing zero-byte stale file", async () => {
    downloadMocks.getInfoAsync.mockResolvedValueOnce({ exists: true, size: 0 });
    let target = "";
    downloadMocks.createDownloadResumable.mockImplementation(
      (_uri: string, nextTarget: string) => {
        target = nextTarget;
        return {
          downloadAsync: async () => ({ status: 200, uri: nextTarget }),
        };
      },
    );
    const result = await downloadMedia(video);
    expect(result).toBe(target);
    expect(downloadMocks.deleteAsync).toHaveBeenCalledWith(target, {
      idempotent: true,
    });
    expect(downloadMocks.createDownloadResumable).toHaveBeenCalledTimes(1);
  });

  it("maps a raw native download rejection to friendly copy", async () => {
    downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
    downloadMocks.createDownloadResumable.mockImplementation(() => ({
      downloadAsync: () =>
        Promise.reject(
          new Error(
            "Call to function 'ExponentFileSystem.getInfoAsync' has been rejected. → Caused by: java.io.IOException: Location '/data/user/0/dev.ppipac.mobile/cache/ppipac-media/x.mp4' isn't readable.",
          ),
        ),
    }));
    await expect(downloadMedia(video)).rejects.toThrow(
      "The video could not be loaded.",
    );
  });

  it("never requests a placeholder or local-only path from /media", async () => {
    await expect(
      downloadMedia({
        ...video,
        id: "notification-media:ca7d2498-2b3e-44ff-bea3-7f2950061c66",
      }),
    ).rejects.toThrow("This attachment will load when the chat refreshes.");
    await expect(
      downloadMedia({ ...video, id: "local-media:file:///missing.mp4" }),
    ).rejects.toThrow("This file is no longer available.");
    expect(downloadMocks.getInfoAsync).not.toHaveBeenCalled();
    expect(downloadMocks.createDownloadResumable).not.toHaveBeenCalled();
  });
});

describe("mediaErrorMessage", () => {
  beforeEach(() => {
    setActiveLocale("en");
  });

  it("hides raw Expo/Java/JS/path errors behind localized friendly copy", () => {
    const raw =
      "Call to function 'ExponentFileSystem.getInfoAsync' has been rejected. → Caused by: java.io.IOException: Location '/data/user/0/dev.ppipac.mobile/cache/ppipac-media/x.mp4' isn't readable.";
    expect(mediaErrorMessage(new Error(raw), "video")).toBe(
      "The video could not be loaded.",
    );
    expect(mediaErrorMessage(raw, "audio")).toBe(
      "The voice note could not be loaded.",
    );
    expect(
      mediaErrorMessage(new Error("ENOENT: no such file, open '/data/x'"), "image"),
    ).toBe("The media could not be loaded.");
    expect(
      mediaErrorMessage(
        new Error("java.lang.IllegalStateException\n    at com.foo.Bar(Bar.java:12)"),
        "open",
      ),
    ).toBe("The media could not be opened.");
    expect(
      mediaErrorMessage(new Error("TypeError: Network request failed"), "video"),
    ).toBe("The video could not be loaded.");
  });

  it("keeps already-friendly errors and localizes the fallback", async () => {
    expect(
      mediaErrorMessage(new Error("The download was interrupted."), "video"),
    ).toBe("The download was interrupted.");
    await loadDictionary("cs");
    setActiveLocale("cs");
    expect(mediaErrorMessage(new Error("ENOENT"), "video")).toBe(
      dictionaries.cs?.["media.videoLoadFailed"],
    );
    setActiveLocale("en");
  });
});

describe("mediaFileCardCopy", () => {
  it("hides 0 B sizes and never duplicates the kind label", () => {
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
        { kind: "document", file_name: "notes.pdf", size_bytes: 0, duration_ms: null },
        "Document",
      ),
    ).toEqual({ title: "notes.pdf", subtitle: "Document" });
    expect(
      mediaFileCardCopy(
        { kind: "document", file_name: "notes.pdf", size_bytes: 2048, duration_ms: null },
        "Document",
      ),
    ).toEqual({ title: "notes.pdf", subtitle: "Document · 2.0 KB" });
  });
});
