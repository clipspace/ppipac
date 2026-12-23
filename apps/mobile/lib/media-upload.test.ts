import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  uploadMedia: vi.fn(),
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
  getInfoAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  getContentUriAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  api: { uploadMedia: apiMocks.uploadMedia },
}));

import { uploadAsset } from "./media";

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
});
