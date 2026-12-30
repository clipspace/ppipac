import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MediaRef } from "@ppipac/contracts";

const downloadMocks = vi.hoisted(() => ({
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  readAsStringAsync: vi.fn(),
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
  readAsStringAsync: downloadMocks.readAsStringAsync,
  getContentUriAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  api: {
    mediaUri: (id: string, options: Record<string, unknown> = {}) =>
      `http://example.test/media/${id}?${Object.entries(options)
        .filter(([, value]) => value === true)
        .map(([name]) => name)
        .join("&")}`,
    mediaHeaders: () => ({ Authorization: "Bearer test" }),
  },
}));

import { translateCurrent } from "./i18n/locales";
import {
  downloadMedia,
  explainMediaFailure,
  fetchMediaObjectUrl,
} from "./media";

const F = "settings.backupDrive.offload.file" as const;

/** Every answer of `GET /media/:id` that needs its own words. */
const refusals = [
  [503, "media_drive_unreachable", `${F}.unreachable`],
  [503, "media_drive_access", `${F}.access`],
  [404, "media_lost", `${F}.lost`],
  [502, "media_damaged", `${F}.damaged`],
  [507, "server_disk_full", `${F}.diskFull`],
  [423, "locked", `${F}.locked`],
] as const;

const clip: MediaRef = {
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

const envelope = (code: string) =>
  JSON.stringify({ error: { code, message: "server words" } });

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  downloadMocks.getInfoAsync.mockResolvedValue({ exists: false });
  downloadMocks.makeDirectoryAsync.mockResolvedValue(undefined);
  downloadMocks.deleteAsync.mockResolvedValue(undefined);
  downloadMocks.readAsStringAsync.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function refuseDownload(status: number, body: string) {
  downloadMocks.readAsStringAsync.mockResolvedValue(body);
  downloadMocks.createDownloadResumable.mockImplementation(
    (_uri: string, target: string) => ({
      downloadAsync: () => Promise.resolve({ status, uri: target }),
    }),
  );
}

describe("a file the server cannot hand out", () => {
  it.each(refusals)("explains %i %s everywhere", async (status, code, key) => {
    const text = translateCurrent(key);
    expect(text).not.toBe(key);

    refuseDownload(status, envelope(code));
    await expect(downloadMedia(clip)).rejects.toThrow(text);
    // The error body must not stay behind as if it were the clip.
    expect(downloadMocks.deleteAsync).toHaveBeenCalled();

    fetchMock.mockImplementation(async () => new Response(envelope(code), { status }));
    await expect(fetchMediaObjectUrl("media-1")).rejects.toThrow(text);
    await expect(explainMediaFailure("media-1")).resolves.toBe(text);
  });

  it("keeps the general message for everything else", async () => {
    refuseDownload(500, "<html>");
    await expect(downloadMedia(clip)).rejects.toThrow(
      translateCurrent("media.downloadFailed"),
    );
    fetchMock.mockImplementation(async () => new Response("<html>", { status: 500 }));
    await expect(fetchMediaObjectUrl("media-1")).rejects.toThrow(
      translateCurrent("media.loadFailed"),
    );
    await expect(explainMediaFailure("media-1")).resolves.toBeNull();
  });
});

describe("explainMediaFailure", () => {
  it("asks for one byte and never spends a view-once view", async () => {
    fetchMock.mockResolvedValue(new Response("x", { status: 206 }));
    await expect(
      explainMediaFailure("media-1", { reveal: true }),
    ).resolves.toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://example.test/media/media-1?reveal");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test",
      Range: "bytes=0-0",
    });
  });

  it("stays quiet when the server cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    await expect(explainMediaFailure("media-1")).resolves.toBeNull();
  });
});
