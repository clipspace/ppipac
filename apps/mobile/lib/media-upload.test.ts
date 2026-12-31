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

import { Platform } from "react-native";

import {
  jpegFileName,
  MAX_UPLOAD_IMAGE_DIMENSION,
  prepareUploadAsset,
  requiresJpegImageUpload,
  uploadAsset,
} from "./media";

const asset = {
  uri: "file:///cache/voice-note-1.m4a",
  name: "voice-note-1.m4a",
  type: "audio/mp4",
};

const media = {
  id: "media-1",
  kind: "audio",
  mime_type: "audio/mp4",
  file_name: "voice-note-1.m4a",
  size_bytes: 1200,
};

describe("uploadAsset options", () => {
  beforeEach(() => {
    apiMocks.uploadMedia.mockReset();
    apiMocks.uploadMedia.mockResolvedValue(media);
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

  it("marks a recorded voice note as voice_note through uploadMedia", async () => {
    await uploadAsset(asset, { kind: "audio", voiceNote: true });
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(asset, {
      kind: "audio",
      voiceNote: true,
    });
  });

  it("leaves the audio file tile as a plain audio upload", async () => {
    await uploadAsset(asset, { kind: "audio" });
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(asset, {
      kind: "audio",
    });
    const sent = apiMocks.uploadMedia.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(sent.voiceNote).toBeUndefined();
  });

  it("infers the audio kind while still carrying the voice-note flag", async () => {
    await uploadAsset(asset, { voiceNote: true });
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(asset, {
      kind: "audio",
      voiceNote: true,
    });
  });

  it("forwards camera dimensions and duration to the upload", async () => {
    const video = {
      uri: "file:///cache/Camera/video.mp4",
      name: "video-1.mp4",
      type: "video/mp4",
      size: 2048,
      width: 1280,
      height: 720,
      durationMs: 7400,
    };
    await uploadAsset(video);
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(video, {
      kind: "video",
      width: 1280,
      height: 720,
      durationMs: 7400,
    });
  });

  it("forwards a recorded waveform along with the voice-note metadata", async () => {
    const voice = {
      ...asset,
      durationMs: 4200,
      waveform: [0, 40, 100],
    };
    await uploadAsset(voice, { kind: "audio", voiceNote: true });
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(voice, {
      kind: "audio",
      voiceNote: true,
      durationMs: 4200,
      waveform: [0, 40, 100],
    });
  });

  it("does not send an empty waveform field", async () => {
    const voice = { ...asset, waveform: [] };
    await uploadAsset(voice, { kind: "audio", voiceNote: true });
    const sent = apiMocks.uploadMedia.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(sent.waveform).toBeUndefined();
  });
});

describe("photo conversion for Instagram JPEG uploads", () => {
  beforeEach(() => {
    apiMocks.uploadMedia.mockReset();
    apiMocks.uploadMedia.mockResolvedValue({
      ...media,
      kind: "image",
      mime_type: "image/jpeg",
      file_name: "photo.jpg",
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

  it("converts a PNG photo to JPEG for a JPEG-only target", async () => {
    const png = {
      uri: "file:///cache/shot.png",
      name: "shot.png",
      type: "image/png",
      size: 99,
    };
    await uploadAsset(png, { convertImagesToJpeg: true });
    expect(manipulatorMocks.manipulateAsync).toHaveBeenCalledWith(
      "file:///cache/shot.png",
      [],
      { compress: 0.9, format: "jpeg" },
    );
    const [sentAsset, sentOptions] = apiMocks.uploadMedia.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(sentAsset).toEqual({
      uri: "file:///cache/converted.jpg",
      width: 1000,
      height: 800,
      name: "shot.jpg",
      type: "image/jpeg",
    });
    expect(sentAsset.size).toBeUndefined();
    expect(sentOptions.kind).toBe("image");
  });

  it("downsizes only when an edge exceeds the cap, preserving orientation", async () => {
    imageSizeMock.mockImplementation(
      (_uri: string, success: (width: number, height: number) => void) =>
        success(6000, 4000),
    );
    await prepareUploadAsset(
      {
        uri: "file:///cache/wide.png",
        name: "wide.png",
        type: "image/png",
      },
      undefined,
      { convertImagesToJpeg: true },
    );
    expect(manipulatorMocks.manipulateAsync.mock.calls[0]?.[1]).toEqual([
      { resize: { width: MAX_UPLOAD_IMAGE_DIMENSION } },
    ]);

    imageSizeMock.mockImplementation(
      (_uri: string, success: (width: number, height: number) => void) =>
        success(3000, 6000),
    );
    await prepareUploadAsset(
      {
        uri: "file:///cache/tall.heic",
        name: "IMG_9.HEIC",
        type: "image/heic",
      },
      undefined,
      { convertImagesToJpeg: true },
    );
    expect(manipulatorMocks.manipulateAsync.mock.calls[1]?.[1]).toEqual([
      { resize: { height: MAX_UPLOAD_IMAGE_DIMENSION } },
    ]);
    const converted = await prepareUploadAsset(
      {
        uri: "file:///cache/tall.heic",
        name: "IMG_9.HEIC",
        type: "image/heic",
      },
      undefined,
      { convertImagesToJpeg: true },
    );
    expect(converted.name).toBe("IMG_9.jpg");
    expect(converted.type).toBe("image/jpeg");
  });

  it("leaves JPEG bytes untouched and normalizes image/jpg", async () => {
    const jpeg = {
      uri: "file:///cache/photo.jpg",
      name: "photo.jpg",
      type: "image/jpeg",
    };
    expect(await prepareUploadAsset(jpeg)).toBe(jpeg);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();

    const jpg = await prepareUploadAsset({
      uri: "file:///cache/photo.jpg",
      name: "photo.JPG",
      type: "image/jpg",
    });
    expect(jpg).toMatchObject({ name: "photo.jpg", type: "image/jpeg" });
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
  });

  it("keeps original bytes for sources that accept PNG, GIF and WebP", async () => {
    for (const type of ["image/png", "image/gif", "image/webp"]) {
      const asset = {
        uri: `file:///cache/photo.${type.split("/")[1]}`,
        name: `photo.${type.split("/")[1]}`,
        type,
        size: 42,
      };
      expect(await prepareUploadAsset(asset)).toBe(asset);
      await uploadAsset(asset);
      const sent = apiMocks.uploadMedia.mock.calls.at(-1)?.[0];
      expect(sent).toBe(asset);
    }
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
  });

  it("converts only for Instagram private user sessions, never web", async () => {
    expect(
      requiresJpegImageUpload("instagram", { media_captions: false }),
    ).toBe(true);
    expect(
      requiresJpegImageUpload("instagram", { media_captions: true }),
    ).toBe(false);
    expect(
      requiresJpegImageUpload("whatsapp", { media_captions: false }),
    ).toBe(false);
    expect(
      requiresJpegImageUpload("facebook", { media_captions: true }),
    ).toBe(false);
    expect(requiresJpegImageUpload(null, { media_captions: false })).toBe(false);
  });

  it("drops a native Web File handle only after the JPEG bytes replace it", async () => {
    const file = { name: "original.png" } as File;
    const prepared = await prepareUploadAsset(
      {
        uri: "blob:original",
        name: "original.png",
        type: "image/png",
        file,
      },
      undefined,
      { convertImagesToJpeg: true },
    );
    expect(prepared.uri).toBe("file:///cache/converted.jpg");
    expect("file" in prepared).toBe(false);
  });

  it("leaves the browser File upload path untouched even when conversion is requested", async () => {
    const original = Platform.OS;
    (Platform as { OS: string }).OS = "web";
    try {
      const file = { name: "original.png" } as File;
      const asset = {
        uri: "blob:original",
        name: "original.png",
        type: "image/png",
        file,
      };
      expect(
        await prepareUploadAsset(asset, undefined, { convertImagesToJpeg: true }),
      ).toBe(asset);
      await uploadAsset(asset, { convertImagesToJpeg: true });
      expect(apiMocks.uploadMedia).toHaveBeenCalledWith(
        asset,
        expect.objectContaining({ kind: "image" }),
      );
      expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    } finally {
      (Platform as { OS: string }).OS = original;
    }
  });

  it("reports a conversion failure instead of uploading non-JPEG bytes", async () => {
    manipulatorMocks.manipulateAsync.mockRejectedValue(new Error("native boom"));
    await expect(
      uploadAsset(
        {
          uri: "file:///cache/broken.png",
          name: "broken.png",
          type: "image/png",
        },
        { convertImagesToJpeg: true },
      ),
    ).rejects.toThrow("The image could not be converted to JPEG.");
    expect(apiMocks.uploadMedia).not.toHaveBeenCalled();
  });

  it("does not transcode videos (non-MP4 reaches the bridge's honest error)", async () => {
    const mov = {
      uri: "file:///cache/clip.mov",
      name: "clip.mov",
      type: "video/quicktime",
    };
    await uploadAsset(mov);
    expect(manipulatorMocks.manipulateAsync).not.toHaveBeenCalled();
    expect(apiMocks.uploadMedia).toHaveBeenCalledWith(mov, { kind: "video" });
  });

  it("builds jpeg filenames without doubling extensions", () => {
    expect(jpegFileName("IMG_1.HEIC")).toBe("IMG_1.jpg");
    expect(jpegFileName("photo.jpeg")).toBe("photo.jpg");
    expect(jpegFileName("no-extension")).toBe("no-extension.jpg");
    expect(jpegFileName("")) .toBe("photo.jpg");
    expect(jpegFileName("dir/photo.png")).toBe("photo.jpg");
  });
});
