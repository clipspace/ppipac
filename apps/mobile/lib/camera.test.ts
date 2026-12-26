import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  CAMERA_MAX_VIDEO_SECONDS,
  CAMERA_PHOTO_MAX_EDGE,
  CAMERA_PREVIEW_ASPECT,
  CAMERA_UPLOAD_MAX_BYTES,
  cameraAccessState,
  cameraFrameSize,
  cameraLensChips,
  cameraPhotoResizeTarget,
  captureToUploadAsset,
  clampCameraZoom,
  canSwitchCameraMode,
  cleanupUriForDiscardedCapture,
  formatRecordingTime,
  isCameraCaptureTooLarge,
  nextCameraFlash,
  photoCapture,
  recordingDurationSeconds,
  recordingElapsed,
  recordingProgress,
  shouldAbortRecordingForSize,
  shouldLoadCameraLenses,
  uploadAssetToCameraCapture,
  videoCapture,
  zoomFromPinch,
} from "./camera";

const mobileRoot = decodeURIComponent(
  new URL("../", import.meta.url).pathname,
);

describe("cameraAccessState", () => {
  it("maps web to unsupported", () => {
    expect(
      cameraAccessState({ platform: "web", status: "granted" }),
    ).toBe("unsupported");
  });

  it("waits for the first native status", () => {
    expect(cameraAccessState({ platform: "ios", status: null })).toBe("checking");
    expect(cameraAccessState({ platform: "android" })).toBe("checking");
  });

  it("grants, asks or blocks according to the OS response", () => {
    expect(
      cameraAccessState({ platform: "android", status: "granted" }),
    ).toBe("granted");
    expect(
      cameraAccessState({
        platform: "android",
        status: "denied",
        canAskAgain: true,
      }),
    ).toBe("request");
    expect(
      cameraAccessState({
        platform: "ios",
        status: "denied",
        canAskAgain: false,
      }),
    ).toBe("blocked");
  });
});

describe("camera control helpers", () => {
  it("cycles photo flash off → auto → on → off", () => {
    expect(nextCameraFlash("off")).toBe("auto");
    expect(nextCameraFlash("auto")).toBe("on");
    expect(nextCameraFlash("on")).toBe("off");
  });

  it("only switches mode when idle", () => {
    expect(canSwitchCameraMode({ recording: false, capturing: false })).toBe(
      true,
    );
    expect(canSwitchCameraMode({ recording: true, capturing: false })).toBe(
      false,
    );
    expect(canSwitchCameraMode({ recording: false, capturing: true })).toBe(
      false,
    );
  });

  it("clamps zoom and pinch scale into 0..1", () => {
    expect(clampCameraZoom(-1)).toBe(0);
    expect(clampCameraZoom(0.4)).toBe(0.4);
    expect(clampCameraZoom(2)).toBe(1);
    expect(clampCameraZoom(Number.NaN)).toBe(0);
    expect(zoomFromPinch(0, 1)).toBe(0);
    expect(zoomFromPinch(0, 2)).toBeGreaterThan(0);
    expect(zoomFromPinch(0.9, 4)).toBe(1);
    expect(zoomFromPinch(0.5, 0)).toBe(0.5);
    expect(zoomFromPinch(0, 0.5)).toBe(0);
    expect(zoomFromPinch(Number.NaN, 2)).toBeGreaterThan(0);
  });
});

describe("recording timer", () => {
  it("formats a floored m:ss clock", () => {
    expect(formatRecordingTime(0)).toBe("0:00");
    expect(formatRecordingTime(7.9)).toBe("0:07");
    expect(formatRecordingTime(59.9)).toBe("0:59");
    expect(formatRecordingTime(CAMERA_MAX_VIDEO_SECONDS)).toBe("1:00");
    expect(formatRecordingTime(3661)).toBe("1:01:01");
  });

  it("reads bad input as 0:00", () => {
    expect(formatRecordingTime(-3)).toBe("0:00");
    expect(formatRecordingTime(null)).toBe("0:00");
    expect(formatRecordingTime(undefined)).toBe("0:00");
    expect(formatRecordingTime(Number.NaN)).toBe("0:00");
  });

  it("computes elapsed seconds safely", () => {
    expect(recordingElapsed(1000, 3500)).toBe(2.5);
    expect(recordingElapsed(3000, 1000)).toBe(0);
    expect(recordingElapsed(Number.NaN, 1000)).toBe(0);
  });

  it("clamps progress to 0..1 and respects the maximum", () => {
    expect(recordingProgress(0)).toBe(0);
    expect(recordingProgress(-4)).toBe(0);
    expect(recordingProgress(15)).toBe(0.25);
    expect(recordingProgress(999)).toBe(1);
    expect(recordingProgress(15, 30)).toBe(0.5);
    expect(recordingProgress(15, 0)).toBe(0.25);
  });

  it("prefers native duration and falls back to stop minus start", () => {
    // A 2.5s clip whose stat finished 10s later still reports 2.5s.
    expect(
      recordingDurationSeconds({
        startedAtMs: 1_000,
        stoppedAtMs: 3_500,
      }),
    ).toBe(2.5);
    expect(
      recordingDurationSeconds({
        reportedSeconds: 7.4,
        startedAtMs: 1_000,
        stoppedAtMs: 3_500,
      }),
    ).toBe(7.4);
  });

  it("clamps duration fallback to 0..60s and ignores junk", () => {
    expect(
      recordingDurationSeconds({
        startedAtMs: 5_000,
        stoppedAtMs: 1_000,
      }),
    ).toBe(0);
    expect(
      recordingDurationSeconds({
        startedAtMs: 0,
        stoppedAtMs: 90_000,
      }),
    ).toBe(CAMERA_MAX_VIDEO_SECONDS);
    expect(
      recordingDurationSeconds({
        reportedSeconds: 999,
        startedAtMs: 0,
        stoppedAtMs: 1_000,
      }),
    ).toBe(CAMERA_MAX_VIDEO_SECONDS);
    expect(
      recordingDurationSeconds({
        reportedSeconds: Number.NaN,
        startedAtMs: Number.NaN,
        stoppedAtMs: 1_000,
      }),
    ).toBe(0);
  });

  it("aborts an in-flight recording once when size exceeds the ceiling", () => {
    expect(shouldAbortRecordingForSize(undefined, false)).toBe(false);
    expect(shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES, false)).toBe(false);
    expect(
      shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES + 1, false),
    ).toBe(true);
    expect(
      shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES + 1, true),
    ).toBe(false);
  });

  it("only cleans up local file:// discarded captures", () => {
    expect(cleanupUriForDiscardedCapture(" file:///cache/Camera/v.mp4 ")).toBe(
      "file:///cache/Camera/v.mp4",
    );
    expect(cleanupUriForDiscardedCapture("file:///cache/p.jpg")).toBe(
      "file:///cache/p.jpg",
    );
    expect(cleanupUriForDiscardedCapture("blob:https://example.test/1")).toBeNull();
    expect(cleanupUriForDiscardedCapture("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(cleanupUriForDiscardedCapture("content://media/external/1")).toBeNull();
    expect(cleanupUriForDiscardedCapture("https://example.test/p.jpg")).toBeNull();
    expect(cleanupUriForDiscardedCapture("")).toBeNull();
    expect(cleanupUriForDiscardedCapture(null)).toBeNull();
    expect(cleanupUriForDiscardedCapture(undefined)).toBeNull();
  });
});

describe("camera framing and capture sizing", () => {
  it("fits a 3:4 preview box inside the screen", () => {
    expect(CAMERA_PREVIEW_ASPECT).toBeCloseTo(0.75);
    const portrait = cameraFrameSize(390, 844);
    expect(portrait.width).toBe(390);
    expect(portrait.height).toBe(520);
    const short = cameraFrameSize(800, 400);
    expect(short.height).toBe(400);
    expect(short.width).toBe(300);
    expect(cameraFrameSize(Number.NaN, 0)).toEqual({ width: 0, height: 0 });
  });

  it("only targets a resize when the longest edge exceeds 4096", () => {
    expect(cameraPhotoResizeTarget(4000, 3000)).toBeNull();
    expect(cameraPhotoResizeTarget(8064, 6048)).toEqual({
      width: CAMERA_PHOTO_MAX_EDGE,
    });
    expect(cameraPhotoResizeTarget(3024, 8064)).toEqual({
      height: CAMERA_PHOTO_MAX_EDGE,
    });
    expect(cameraPhotoResizeTarget(undefined, 5000)).toBeNull();
    expect(cameraPhotoResizeTarget(Number.NaN, 5000)).toBeNull();
  });

  it("maps a system-camera upload asset into the review capture shape", () => {
    expect(
      uploadAssetToCameraCapture({
        uri: "file:///cache/sys.jpg",
        name: "IMG_1.jpg",
        type: "image/jpeg",
        size: 1234,
        width: 4032,
        height: 3024,
      }),
    ).toEqual({
      uri: "file:///cache/sys.jpg",
      fileName: "IMG_1.jpg",
      mimeType: "image/jpeg",
      fileSize: 1234,
      width: 4032,
      height: 3024,
    });
    expect(
      uploadAssetToCameraCapture({
        uri: "file:///cache/sys.jpg",
        name: "",
        type: "",
      }),
    ).toMatchObject({ fileName: expect.stringMatching(/^photo-\d+\.jpg$/), mimeType: "image/jpeg" });
  });

  it("builds 0.5× and 1× lens chips, ignoring telephoto", () => {
    expect(
      cameraLensChips([
        { deviceType: "AVCaptureDeviceTypeBuiltInWideAngleCamera" },
        { deviceType: "AVCaptureDeviceTypeBuiltInUltraWideCamera" },
        { deviceType: "AVCaptureDeviceTypeBuiltInTelephotoCamera" },
      ]),
    ).toEqual([
      {
        id: "ultraWide",
        deviceType: "AVCaptureDeviceTypeBuiltInUltraWideCamera",
        label: "0.5×",
        accessibilityKey: "camera.lensUltraWide",
      },
      {
        id: "wide",
        deviceType: "AVCaptureDeviceTypeBuiltInWideAngleCamera",
        label: "1×",
        accessibilityKey: "camera.lensWide",
      },
    ]);
    expect(cameraLensChips([])).toEqual([]);
    expect(
      cameraLensChips([{ deviceType: "AVCaptureDeviceTypeBuiltInTelephotoCamera" }]),
    ).toEqual([]);
  });

  it("builds Android lens chips from the expo-camera patch ids", () => {
    expect(
      cameraLensChips([
        { deviceType: "back-wide", localizedName: "Back Wide Angle Camera" },
        { deviceType: "back-ultra-wide", localizedName: "Back Ultra Wide Camera" },
      ]),
    ).toEqual([
      {
        id: "ultraWide",
        deviceType: "back-ultra-wide",
        label: "0.5×",
        accessibilityKey: "camera.lensUltraWide",
      },
      {
        id: "wide",
        deviceType: "back-wide",
        label: "1×",
        accessibilityKey: "camera.lensWide",
      },
    ]);
  });

  it("only loads lens chips where the platform supports them", () => {
    expect(shouldLoadCameraLenses("ios", "back")).toBe(true);
    expect(shouldLoadCameraLenses("ios", "front")).toBe(true);
    expect(shouldLoadCameraLenses("android", "back")).toBe(true);
    expect(shouldLoadCameraLenses("android", "front")).toBe(false);
    expect(shouldLoadCameraLenses("web", "back")).toBe(false);
  });
});

describe("capture mapping", () => {
  it("turns a camera picture into a JPEG upload asset", () => {
    const capture = photoCapture(
      { uri: "file:///cache/Camera/photo.jpg", width: 1080, height: 1920, format: "jpg" },
      1_700_000_000_000,
    );
    expect(capture).toEqual({
      uri: "file:///cache/Camera/photo.jpg",
      width: 1080,
      height: 1920,
      mimeType: "image/jpeg",
      fileName: "photo-1700000000000.jpg",
    });
    expect(captureToUploadAsset(capture)).toEqual({
      uri: "file:///cache/Camera/photo.jpg",
      name: "photo-1700000000000.jpg",
      type: "image/jpeg",
      width: 1080,
      height: 1920,
    });
  });

  it("flags files above the server upload ceiling", () => {
    expect(isCameraCaptureTooLarge(undefined)).toBe(false);
    expect(isCameraCaptureTooLarge(CAMERA_UPLOAD_MAX_BYTES)).toBe(false);
    expect(isCameraCaptureTooLarge(CAMERA_UPLOAD_MAX_BYTES + 1)).toBe(true);
    expect(isCameraCaptureTooLarge(Number.NaN)).toBe(false);
  });

  it("keeps a PNG capture honest if the platform returns one", () => {
    const capture = photoCapture(
      { uri: "blob:picture", format: "png" },
      42,
    );
    expect(capture.mimeType).toBe("image/png");
    expect(capture.fileName).toBe("photo-42.png");
  });

  it("maps Android mp4 and iOS mov recordings with their real container", () => {
    const android = videoCapture(
      { uri: "file:///cache/Camera/video.mp4", fileSize: 2048 },
      1000,
      7.4,
    );
    expect(android).toEqual({
      uri: "file:///cache/Camera/video.mp4",
      mimeType: "video/mp4",
      fileName: "video-1000.mp4",
      fileSize: 2048,
      duration: 7.4,
    });
    expect(captureToUploadAsset(android)).toEqual({
      uri: "file:///cache/Camera/video.mp4",
      name: "video-1000.mp4",
      type: "video/mp4",
      size: 2048,
      durationMs: 7400,
    });

    const ios = videoCapture(
      { uri: "file:///var/mobile/Camera/ABC.mov?token=1" },
      2000,
      NaN,
    );
    expect(ios.mimeType).toBe("video/quicktime");
    expect(ios.fileName).toBe("video-2000.mov");
    expect(ios.duration).toBe(0);
    expect(ios.fileSize).toBeUndefined();
  });

  it("falls back to mp4 for unknown recording extensions", () => {
    const capture = videoCapture(
      { uri: "file:///cache/Camera/recording", fileSize: 0 },
      3000,
      -1,
    );
    expect(capture.mimeType).toBe("video/mp4");
    expect(capture.fileName).toBe("video-3000.mp4");
    expect(capture.fileSize).toBeUndefined();
    expect(capture.duration).toBe(0);
  });
});

describe("camera open stability", () => {
  const source = readFileSync(
    `${mobileRoot}app/(app)/camera.tsx`,
    "utf8",
  );

  it("does not negotiate or pass an Android still-picture size", () => {
    expect(source).not.toMatch(/getAvailablePictureSizesAsync/);
    expect(source).not.toMatch(/pickCameraPictureSize/);
    expect(source).not.toMatch(/\bpictureSize\s*=/);
  });

  it("remounts CameraView only for explicit user actions", () => {
    expect(source).toMatch(/const \[cameraKey, setCameraKey\] = useState\(0\)/);
    const bumps = source.match(/setCameraKey\(\(key\) => key \+ 1\)/g) ?? [];
    // Mode switch, manual lens flip, and the mount-error retry button.
    expect(bumps).toHaveLength(3);
    expect(source).toMatch(/onCameraReady=\{\(\) => setReady\(true\)\}/);
  });

  it("keeps the default lens unset so lens discovery cannot rebind", () => {
    expect(source).toMatch(
      /const \[selectedLens, setSelectedLens\] = useState<string \| undefined>\(undefined\)/,
    );
    expect(source.match(/setSelectedLens\(chip\.deviceType\)/g) ?? []).toHaveLength(1);
    expect(source.match(/setSelectedLens\(undefined\)/g) ?? []).toHaveLength(2);
  });
});
