import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  uploadMedia: vi.fn(),
}));
const imageSizeMock = vi.hoisted(() => vi.fn());
const manipulatorMocks = vi.hoisted(() => ({
  manipulateAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Platform: { OS: "android" },
  Image: {
    getSize: (...args: unknown[]) => imageSizeMock(...args),
  },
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
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  getContentUriAsync: vi.fn(),
}));
vi.mock("expo-image-manipulator", () => ({
  manipulateAsync: manipulatorMocks.manipulateAsync,
  SaveFormat: { JPEG: "jpeg", PNG: "png", WEBP: "webp" },
}));
vi.mock("./api", () => ({
  api: { uploadMedia: apiMocks.uploadMedia },
}));

import {
  outboxLocalMediaInput,
  outboxUploadAsset,
  outboxUploadOptions,
  prepareOutboxMediaInputs,
  uploadOutboxMedia,
  type OutboxUploadableMedia,
} from "./outbox-upload";

beforeEach(() => {
  apiMocks.uploadMedia.mockReset();
  apiMocks.uploadMedia.mockResolvedValue({
    id: "media-1",
    kind: "image",
    mime_type: "image/jpeg",
    file_name: "photo.jpg",
    size_bytes: 120,
  });
  imageSizeMock.mockReset();
  imageSizeMock.mockImplementation(
    (_uri: string, success: (width: number, height: number) => void) =>
      success(1000, 800),
  );
  manipulatorMocks.manipulateAsync.mockReset();
  manipulatorMocks.manipulateAsync.mockResolvedValue({
    uri: "file:///cache/converted.jpg",
    width: 1000,
    height: 800,
  });
});

function media(overrides: Partial<OutboxUploadableMedia> = {}): OutboxUploadableMedia {
  return {
    local_uri: "file:///doc/outbox/e1/photo.jpg",
    file_name: "photo.jpg",
    mime: "image/jpeg",
    kind: "image",
    size_bytes: 100,
    ...overrides,
  };
}

describe("persisted outbox media upload pipeline", () => {
  beforeEach(() => {
    apiMocks.uploadMedia.mockReset();
    apiMocks.uploadMedia.mockResolvedValue({
      id: "media-1",
      kind: "image",
      mime_type: "image/jpeg",
      file_name: "photo.jpg",
      size_bytes: 120,
    });
    imageSizeMock.mockReset();
    imageSizeMock.mockImplementation(
      (_uri: string, success: (width: number, height: number) => void) =>
        success(1000, 800),
    );
    manipulatorMocks.manipulateAsync.mockReset();
    manipulatorMocks.manipulateAsync.mockResolvedValue({
      uri: "file:///cache/converted.jpg",
      width: 1000,
      height: 800,
    });
  });

  it("converts a persisted PNG to JPEG for a JPEG-only upload target", async () => {
    const png = media({
      local_uri: "file:///doc/outbox/e1/shot.png",
      file_name: "shot.png",
      mime: "image/png",
      size_bytes: 99,
      convert_images_to_jpeg: true,
    });
    await uploadOutboxMedia(png);
    expect(manipulatorMocks.manipulateAsync).toHaveBeenCalledWith(
      "file:///doc/outbox/e1/shot.png",
      [],
      { compress: 0.9, format: "jpeg" },
    );
    const [asset, options] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(asset).toEqual({
      uri: "file:///cache/converted.jpg",
      width: 1000,
      height: 800,
      name: "shot.jpg",
      type: "image/jpeg",
    });
    expect(options.kind).toBe("image");
  });

  it("resizes and converts a persisted HEIC image beyond the dimension cap", async () => {
    imageSizeMock.mockImplementation(
      (_uri: string, success: (width: number, height: number) => void) =>
        success(3000, 6000),
    );
    const heic = media({
      local_uri: "file:///doc/outbox/e1/IMG_9.HEIC",
      file_name: "IMG_9.HEIC",
      mime: "image/heic",
      convert_images_to_jpeg: true,
    });
    await uploadOutboxMedia(heic);
    expect(manipulatorMocks.manipulateAsync.mock.calls[0]?.[1]).toEqual([
      { resize: { height: 4096 } },
    ]);
    const [asset] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(asset.name).toBe("IMG_9.jpg");
    expect(asset.type).toBe("image/jpeg");
  });

  it("keeps a PNG untouched when the source accepts PNG bytes", async () => {
    const png = media({
      local_uri: "file:///doc/outbox/e1/shot.png",
      file_name: "shot.png",
      mime: "image/png",
      size_bytes: 99,
    });
    await uploadOutboxMedia(png);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    const [asset, options] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(asset).toEqual({
      uri: "file:///doc/outbox/e1/shot.png",
      name: "shot.png",
      type: "image/png",
      size: 99,
    });
    expect(options).toEqual({ kind: "image" });
  });

  it("leaves a persisted JPEG photo as-is but forwards dimensions", async () => {
    const photo = media({
      local_uri: "file:///doc/outbox/e1/photo.jpg",
      width: 1200,
      height: 800,
      convert_images_to_jpeg: true,
    });
    await uploadOutboxMedia(photo);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    const [, options] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(options).toEqual({ kind: "image", width: 1200, height: 800 });
  });

  it("forwards video dimensions and duration", async () => {
    const video = media({
      local_uri: "file:///doc/outbox/e1/clip.mp4",
      file_name: "clip.mp4",
      mime: "video/mp4",
      kind: "video",
      width: 1280,
      height: 720,
      duration_ms: 7400,
    });
    await uploadOutboxMedia(video);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    const [, options] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(options).toEqual({
      kind: "video",
      width: 1280,
      height: 720,
      durationMs: 7400,
    });
  });

  it("keeps a voice note marked as voice_note and audio file as plain audio", async () => {
    await uploadOutboxMedia(
      media({
        local_uri: "file:///doc/outbox/e1/note.m4a",
        file_name: "note.m4a",
        mime: "audio/mp4",
        kind: "voice",
        voice_note: true,
        duration_ms: 4200,
        waveform: [0, 45, 100],
      }),
    );
    expect(apiMocks.uploadMedia.mock.calls[0]?.[1]).toEqual({
      kind: "audio",
      voiceNote: true,
      durationMs: 4200,
      waveform: [0, 45, 100],
    });
    expect(apiMocks.uploadMedia.mock.calls[0]?.[0]).toMatchObject({
      durationMs: 4200,
      waveform: [0, 45, 100],
    });
    apiMocks.uploadMedia.mockClear();
    await uploadOutboxMedia(
      media({
        local_uri: "file:///doc/outbox/e1/song.mp3",
        file_name: "song.mp3",
        mime: "audio/mpeg",
        kind: "audio",
        voice_note: false,
      }),
    );
    expect(apiMocks.uploadMedia.mock.calls[0]?.[1]).toEqual({ kind: "audio" });
  });

  it("forwards view_once so the uploaded media keeps its original flag", async () => {
    await uploadOutboxMedia(
      media({
        local_uri: "file:///doc/outbox/e1/once.jpg",
        file_name: "once.jpg",
        view_once: true,
      }),
    );
    const [asset, options] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(asset.name).toBe("once.jpg");
    expect(options).toEqual({ kind: "image", viewOnce: true });
  });

  it("builds asset/options helpers for documents and voice notes", () => {
    const doc = outboxUploadAsset(
      media({
        local_uri: "file:///doc/outbox/e1/file.pdf",
        file_name: "file.pdf",
        mime: "application/pdf",
        kind: "document",
      }),
    );
    expect(doc).toMatchObject({
      uri: "file:///doc/outbox/e1/file.pdf",
      name: "file.pdf",
      type: "application/pdf",
    });
    expect(
      outboxUploadOptions({
        kind: "voice",
        view_once: false,
        voice_note: true,
      }),
    ).toEqual({ kind: "audio", voiceNote: true });
  });
});

describe("failed-bubble local media retry input", () => {
  it("rebuilds the original photo asset/kind/flags without a server media id", () => {
    const input = outboxLocalMediaInput(
      {
        uri: "file:///cache/shot.png",
        name: "shot.png",
        mime: "image/png",
        kind: "image",
        viewOnce: true,
        width: 1200,
        height: 800,
        size: 77,
      },
      false,
    );
    expect(input).toMatchObject({
      kind: "image",
      file_name: "shot.png",
      mime: "image/png",
      view_once: true,
      width: 1200,
      height: 800,
      size_bytes: 77,
      asset: {
        uri: "file:///cache/shot.png",
        name: "shot.png",
        type: "image/png",
        width: 1200,
        height: 800,
        size: 77,
      },
    });
    expect(input.uploaded_media_id).toBeUndefined();
  });

  it("rebuilds a voice note with its duration and voice flag", () => {
    const input = outboxLocalMediaInput(
      {
        uri: "file:///cache/note.m4a",
        name: "note.m4a",
        mime: "audio/mp4",
        kind: "audio",
        voiceNote: true,
        durationMs: 4200,
        waveform: [0, 55, 100],
      },
      false,
    );
    expect(input).toMatchObject({
      kind: "voice",
      voice_note: true,
      duration_ms: 4200,
      waveform: [0, 55, 100],
      asset: { durationMs: 4200, waveform: [0, 55, 100] },
    });
  });

  it("reuses a persisted prepared JPEG on retry without converting again", async () => {
    const persisted = media({
      local_uri: "file:///doc/outbox/e1/shot.jpg",
      file_name: "shot.jpg",
      mime: "image/jpeg",
      convert_images_to_jpeg: true,
    });
    apiMocks.uploadMedia
      .mockRejectedValueOnce({ status: 0, code: "network_error" })
      .mockResolvedValueOnce({ id: "media-2" });
    await expect(uploadOutboxMedia(persisted)).rejects.toMatchObject({
      code: "network_error",
    });
    await uploadOutboxMedia(persisted);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    expect(apiMocks.uploadMedia).toHaveBeenCalledTimes(2);
    expect(apiMocks.uploadMedia.mock.calls[1]?.[0]).toMatchObject({
      uri: "file:///doc/outbox/e1/shot.jpg",
      name: "shot.jpg",
      type: "image/jpeg",
    });
  });
});

describe("enqueue-time preparation of persisted media", () => {
  it("persists the converted JPEG name/mime/dimensions and convert flag", async () => {
    const [prepared] = await prepareOutboxMediaInputs(
      [
        {
          asset: {
            uri: "file:///cache/shot.png",
            name: "shot.png",
            type: "image/png",
            size: 99,
          },
          kind: "image",
          size_bytes: 99,
        },
      ],
      true,
    );
    expect(manipulatorMocks.manipulateAsync).toHaveBeenCalledWith(
      "file:///cache/shot.png",
      [],
      { compress: 0.9, format: "jpeg" },
    );
    expect(prepared).toMatchObject({
      asset: {
        uri: "file:///cache/converted.jpg",
        name: "shot.jpg",
        type: "image/jpeg",
        width: 1000,
        height: 800,
      },
      file_name: "shot.jpg",
      mime: "image/jpeg",
      width: 1000,
      height: 800,
      convert_images_to_jpeg: true,
    });
    // Converted size is measured from the persisted file, not the old PNG.
    expect(prepared?.size_bytes).toBeUndefined();
  });

  it("leaves video, voice and non-JPEG targets untouched at enqueue", async () => {
    const prepared = await prepareOutboxMediaInputs(
      [
        {
          asset: {
            uri: "file:///cache/clip.mp4",
            name: "clip.mp4",
            type: "video/mp4",
            width: 1280,
            height: 720,
            durationMs: 7400,
            size: 2048,
          },
          kind: "video",
          size_bytes: 2048,
        },
        {
          asset: {
            uri: "file:///cache/note.m4a",
            name: "note.m4a",
            type: "audio/mp4",
            size: 500,
          },
          kind: "voice",
          voice_note: true,
        },
        {
          asset: {
            uri: "file:///cache/shot.png",
            name: "shot.png",
            type: "image/png",
            size: 99,
          },
          kind: "image",
          size_bytes: 99,
        },
      ],
      false,
    );
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    expect(prepared[0]).toMatchObject({
      kind: "video",
      width: 1280,
      height: 720,
      duration_ms: 7400,
      size_bytes: 2048,
      asset: { uri: "file:///cache/clip.mp4" },
    });
    expect(prepared[1]).toMatchObject({
      kind: "voice",
      voice_note: true,
      asset: { uri: "file:///cache/note.m4a" },
    });
    expect(prepared[2]).toMatchObject({
      kind: "image",
      file_name: "shot.png",
      mime: "image/png",
      asset: { uri: "file:///cache/shot.png" },
    });
    expect(prepared[2]?.convert_images_to_jpeg).toBeUndefined();
  });
});
