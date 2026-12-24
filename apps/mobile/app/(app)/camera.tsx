/**
 * Custom in-app camera for chat attachments: live preview, photo capture and
 * video recording (up to 60 seconds) with our own controls, plus a review
 * step and a shortcut to the existing device gallery picker.
 *
 * The screen is opened by `lib/camera-route.ts` and resolves the composer's
 * promise with `UploadAsset[]` (empty on cancel), exactly like the gallery
 * picker. Permission handling happens here before `CameraView` mounts:
 * camera first, microphone only when video mode needs it. If the camera is
 * denied or cannot start, the screen explains why and offers the system
 * settings bridge instead of failing silently.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import * as FileSystem from "expo-file-system/legacy";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions,
  type CameraType,
  type FlashMode,
} from "expo-camera";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { runOnJS, useSharedValue } from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { GalleryVideoThumb } from "@/components/gallery-video-thumb";
import {
  CAMERA_MAX_VIDEO_SECONDS,
  CAMERA_PHOTO_JPEG_QUALITY,
  CAMERA_PROGRESS_INTERVAL_SECONDS,
  CAMERA_UPLOAD_MAX_BYTES,
  cameraAccessState,
  cameraFrameSize,
  cameraLensChips,
  cameraPhotoResizeTarget,
  captureToUploadAsset,
  canSwitchCameraMode,
  cleanupUriForDiscardedCapture,
  formatRecordingTime,
  isCameraCaptureTooLarge,
  nextCameraFlash,
  photoCapture,
  pickCameraPictureSize,
  recordingDurationSeconds,
  recordingElapsed,
  recordingProgress,
  shouldAbortRecordingForSize,
  shouldLoadCameraLenses,
  uploadAssetToCameraCapture,
  videoCapture,
  zoomFromPinch,
  type CameraCapture,
  type CameraFlashChoice,
  type CameraLensInfo,
  type CameraModeChoice,
} from "@/lib/camera";
import { takeCameraResult } from "@/lib/camera-route";
import { openGalleryPicker } from "@/lib/media-picker-route";
import { archiveCapturedMedia, pickCameraImage } from "@/lib/media";
import { selection as selectionHaptic, tapLight, tapMedium } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";

/** Let the gallery's own pop animation finish before the camera pops too. */
const GALLERY_RETURN_MS = 240;

const WHITE = "#FFFFFF";
const BLACK = "#000000";
const MUTED_ON_DARK = "rgba(255,255,255,0.72)";
const SURFACE_ON_DARK = "rgba(0,0,0,0.42)";
const RECORD_RED = "#FF3B30";

interface PendingCapture {
  capture: CameraCapture;
  kind: CameraModeChoice;
  /** The system camera path already archived its shot to the gallery. */
  archived?: boolean;
}

/** Best-effort removal of a discarded capture's temp file (never uploaded). */
function deleteTempCapture(uri: string | null | undefined): void {
  const target = cleanupUriForDiscardedCapture(uri);
  if (!target) return;
  void FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
}

/**
 * Downscale an oversized camera photo to the 4096 px cap before review; the
 * server recompresses larger inputs anyway, so this keeps uploads fast and
 * under the 50 MiB ceiling. On any manipulation failure the original is kept.
 */
async function shrinkCapturedPhoto(capture: CameraCapture): Promise<CameraCapture> {
  if (Platform.OS === "web") return capture;
  const target = cameraPhotoResizeTarget(capture.width, capture.height);
  if (!target) return capture;
  try {
    const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
    const resized = await manipulateAsync(capture.uri, [{ resize: target }], {
      compress: CAMERA_PHOTO_JPEG_QUALITY,
      format: SaveFormat.JPEG,
    });
    if (!resized?.uri) return capture;
    if (resized.uri !== capture.uri) deleteTempCapture(capture.uri);
    return {
      ...capture,
      uri: resized.uri,
      mimeType: "image/jpeg",
      fileName: capture.fileName.replace(/\.[A-Za-z0-9]+$/, ".jpg"),
      ...(typeof resized.width === "number" && resized.width > 0
        ? { width: resized.width }
        : {}),
      ...(typeof resized.height === "number" && resized.height > 0
        ? { height: resized.height }
        : {}),
    };
  } catch {
    return capture;
  }
}

export default function CameraScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const frame = useMemo(
    () => cameraFrameSize(screenWidth, screenHeight),
    [screenWidth, screenHeight],
  );
  const { t } = useI18n();
  const params = useLocalSearchParams<{ limit?: string }>();
  const galleryLimit = Math.max(1, Number.parseInt(params.limit ?? "1", 10) || 1);

  const [cameraPermission, requestCameraPermission, getCameraPermission] =
    useCameraPermissions();
  const [micPermission, requestMicPermission, getMicPermission] =
    useMicrophonePermissions();

  const cameraRef = useRef<CameraView>(null);
  const finishedRef = useRef(false);
  const mountedRef = useRef(true);
  const askedCameraRef = useRef(false);
  const busyRef = useRef(false);
  const pickingRef = useRef(false);
  const confirmingRef = useRef(false);
  const recordingRef = useRef(false);
  const recordStartedAtRef = useRef<number | null>(null);
  const recordAbortRef = useRef(false);
  const recordTooLargeRef = useRef(false);
  const recordProgressRef = useRef<{ duration: number; fileSize?: number }>({
    duration: 0,
  });
  const pendingRef = useRef<PendingCapture | null>(null);

  const [mode, setMode] = useState<CameraModeChoice>("photo");
  const [facing, setFacing] = useState<CameraType>("back");
  const [flash, setFlash] = useState<CameraFlashChoice>("off");
  const [torch, setTorch] = useState(false);
  const [grid, setGrid] = useState(true);
  const [zoom, setZoom] = useState(0);
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const [lenses, setLenses] = useState<CameraLensInfo[]>([]);
  const [selectedLens, setSelectedLens] = useState<string | undefined>(undefined);
  const zoomSV = useSharedValue(0);
  const pinchBaseSV = useSharedValue(0);
  const [ready, setReady] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const [mountError, setMountError] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  /** Mic just changed: wait for `mute` to commit before recordAsync. */
  const [pendingRecordMute, setPendingRecordMute] = useState<boolean | null>(
    null,
  );
  const [recordStartedAt, setRecordStartedAt] = useState<number | null>(null);
  const [recordDuration, setRecordDuration] = useState(0);
  const [pending, setPending] = useState<PendingCapture | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [micAllowed, setMicAllowed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setPendingCapture = useCallback((next: PendingCapture | null) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  const access = cameraAccessState({
    platform: Platform.OS,
    status: cameraPermission?.status,
    canAskAgain: cameraPermission?.canAskAgain,
  });

  /* ---------------------------------------------------------------------- */
  /* Permissions                                                             */
  /* ---------------------------------------------------------------------- */

  // First launch on a device where the OS still allows asking: show the real
  // prompt straight away instead of making the user tap twice.
  useEffect(() => {
    if (Platform.OS === "web" || !cameraPermission || askedCameraRef.current) {
      return;
    }
    if (
      cameraPermission.status === "undetermined" &&
      cameraPermission.canAskAgain
    ) {
      askedCameraRef.current = true;
      void requestCameraPermission().catch(() => {});
    }
  }, [cameraPermission, requestCameraPermission]);

  const refreshLenses = useCallback(() => {
    const current = cameraRef.current;
    if (!current || !shouldLoadCameraLenses(Platform.OS, facing)) return;
    try {
      // Guarded: an old/unpatched native build may not expose lens discovery,
      // and unsupported devices must simply keep the lens chips hidden.
      void current
        .getAvailableLensesAsync()
        .then((next) => {
          if (mountedRef.current) setLenses(next ?? []);
        })
        .catch(() => {});
    } catch {
      // No lens API in this native build.
    }
  }, [facing]);

  // Android: pick the largest 4:3 still size within 4096 px so the captured
  // photo matches the 3:4 preview and does not re-encode a huge sensor frame.
  useEffect(() => {
    if (Platform.OS !== "android" || !ready || !cameraRef.current) return;
    let active = true;
    void cameraRef.current
      .getAvailablePictureSizesAsync()
      .then((sizes) => {
        if (!active || !mountedRef.current) return;
        const best = pickCameraPictureSize(sizes);
        if (best && best !== pictureSize) {
          setPictureSize(best);
          setReady(false);
          setCameraKey((key) => key + 1);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cameraKey, facing, pictureSize, ready]);

  // iOS/Android: discover wide / ultra-wide lenses once the camera session is ready.
  useEffect(() => {
    if (!shouldLoadCameraLenses(Platform.OS, facing) || !ready) return;
    refreshLenses();
  }, [cameraKey, facing, ready, refreshLenses]);

  useEffect(() => {
    setMicAllowed(Boolean(micPermission?.granted));
  }, [micPermission?.granted]);

  const ensureMicrophone = useCallback(async (): Promise<boolean> => {
    try {
      if (micPermission?.granted) return true;
      const current = await getMicPermission();
      if (current.granted) return true;
      if (current.canAskAgain) {
        const next = await requestMicPermission();
        return next.granted;
      }
    } catch {
      // Denied or unavailable: video can still record muted.
    }
    return false;
  }, [micPermission?.granted, getMicPermission, requestMicPermission]);

  /* ---------------------------------------------------------------------- */
  /* Finish / close                                                          */
  /* ---------------------------------------------------------------------- */

  const finish = useCallback(
    (assets: Parameters<typeof takeCameraResult>[0]) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      recordingRef.current = false;
      setPendingRecordMute(null);
      setTorch(false);
      setSelectedLens(undefined);
      setLenses([]);
      takeCameraResult(assets);
      if (router.canGoBack()) router.back();
      else router.replace("/(app)");
    },
    [router],
  );

  const stopRecording = useCallback(() => {
    if (!recordingRef.current) return;
    try {
      cameraRef.current?.stopRecording();
    } catch {
      // The recorder may already have stopped at maxDuration.
    }
  }, []);

  const closeCamera = useCallback(() => {
    if (recordingRef.current) stopRecording();
    if (pendingRef.current) {
      deleteTempCapture(pendingRef.current.capture.uri);
      pendingRef.current = null;
    }
    tapLight();
    finish([]);
  }, [finish, stopRecording]);

  // Coming back from system Settings: refresh both permissions. Going to the
  // background mid-recording finishes the clip instead of losing the session.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void getCameraPermission().catch(() => {});
        void getMicPermission().catch(() => {});
      } else if (recordingRef.current) {
        stopRecording();
      }
    });
    return () => subscription.remove();
  }, [getCameraPermission, getMicPermission, stopRecording]);

  // Hardware back: discard the review first, stop a recording, then close.
  // While the gallery picker sits on top this screen is not focused; let the
  // picker handle its own back press instead of swallowing it here.
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (!isFocused) return false;
        if (finishedRef.current) return true;
        if (pending) {
          if (!confirmingRef.current) {
            if (pendingRef.current) {
              deleteTempCapture(pendingRef.current.capture.uri);
            }
            setPendingCapture(null);
            setError(null);
          }
          return true;
        }
        if (recordingRef.current) {
          stopRecording();
          return true;
        }
        if (busyRef.current || pickingRef.current) return true;
        closeCamera();
        return true;
      },
    );
    return () => subscription.remove();
  }, [isFocused, pending, closeCamera, setPendingCapture, stopRecording]);

  // Navigating away (gesture, programmatic pop, layout unmount) must settle
  // the composer's promise and release the recorder/camera.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recordingRef.current) {
        recordingRef.current = false;
        try {
          cameraRef.current?.stopRecording();
        } catch {
          // Camera already unmounted.
        }
      }
      if (pendingRef.current) {
        deleteTempCapture(pendingRef.current.capture.uri);
        pendingRef.current = null;
      }
      if (!finishedRef.current) {
        finishedRef.current = true;
        takeCameraResult(null);
      }
    };
  }, []);

  /* ---------------------------------------------------------------------- */
  /* Zoom                                                                    */
  /* ---------------------------------------------------------------------- */

  const resetZoom = useCallback(() => {
    zoomSV.value = 0;
    setZoom(0);
  }, [zoomSV]);

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          "worklet";
          pinchBaseSV.value = zoomSV.value;
        })
        .onUpdate((event) => {
          "worklet";
          const next = zoomFromPinch(pinchBaseSV.value, event.scale);
          zoomSV.value = next;
          runOnJS(setZoom)(next);
        }),
    [pinchBaseSV, zoomSV],
  );

  /* ---------------------------------------------------------------------- */
  /* Controls                                                                */
  /* ---------------------------------------------------------------------- */

  const chooseMode = useCallback(
    (next: CameraModeChoice) => {
      if (next === mode) return;
      if (
        !canSwitchCameraMode({
          recording: recordingRef.current,
          capturing: busyRef.current,
        })
      ) {
        return;
      }
      selectionHaptic();
      setError(null);
      setMode(next);
      setTorch(false);
      resetZoom();
      setRecordDuration(0);
      // Remount CameraView so onCameraReady fires for the reconfigured
      // session; otherwise the shutter could fire before the camera binds.
      setReady(false);
      setCameraKey((key) => key + 1);
      if (next === "video") void ensureMicrophone();
    },
    [ensureMicrophone, mode, resetZoom],
  );

  const flipCamera = useCallback(() => {
    if (recordingRef.current || busyRef.current || pending) return;
    tapLight();
    setFacing((current) => (current === "back" ? "front" : "back"));
    setTorch(false);
    resetZoom();
    setSelectedLens(undefined);
    setLenses([]);
    setReady(false);
    setCameraKey((key) => key + 1);
  }, [pending, resetZoom]);

  const cycleLight = useCallback(() => {
    if (mode === "photo") {
      tapLight();
      setFlash((current) => nextCameraFlash(current));
      return;
    }
    if (facing === "front") return;
    tapLight();
    setTorch((current) => !current);
  }, [facing, mode]);

  const toggleGrid = useCallback(() => {
    tapLight();
    setGrid((current) => !current);
  }, []);

  const takePhoto = useCallback(async () => {
    if (
      !ready ||
      mountError ||
      busyRef.current ||
      recordingRef.current ||
      pending ||
      !cameraRef.current
    ) {
      return;
    }
    busyRef.current = true;
    setPhotoBusy(true);
    setError(null);
    tapMedium();
    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 1,
        exif: false,
      });
      if (!mountedRef.current) {
        deleteTempCapture(picture?.uri);
        return;
      }
      if (!picture?.uri) throw new Error("empty capture");
      const capture = await shrinkCapturedPhoto(
        photoCapture(picture, Date.now()),
      );
      if (!mountedRef.current) {
        deleteTempCapture(capture.uri);
        return;
      }
      setPendingCapture({
        capture,
        kind: "photo",
      });
    } catch {
      if (mountedRef.current) setError(t("camera.captureFailed"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPhotoBusy(false);
    }
  }, [mountError, pending, ready, setPendingCapture, t]);

  const beginRecordingNow = useCallback(async () => {
    if (finishedRef.current || !mountedRef.current || !cameraRef.current) {
      busyRef.current = false;
      if (mountedRef.current) setPendingRecordMute(null);
      return;
    }
    const startedAt = Date.now();
    recordStartedAtRef.current = startedAt;
    recordProgressRef.current = { duration: 0 };
    recordAbortRef.current = false;
    recordTooLargeRef.current = false;
    setRecordDuration(0);
    setRecordStartedAt(startedAt);
    recordingRef.current = true;
    setRecording(true);
    busyRef.current = false;
    try {
      const result = await cameraRef.current.recordAsync({
        maxDuration: CAMERA_MAX_VIDEO_SECONDS,
        maxFileSize: CAMERA_UPLOAD_MAX_BYTES,
        progressUpdateInterval: CAMERA_PROGRESS_INTERVAL_SECONDS,
      });
      // Capture stop time before any slow file stat so the fallback duration
      // reflects the recording, not the filesystem latency.
      const stoppedAt = Date.now();
      if (!mountedRef.current) {
        deleteTempCapture(result?.uri);
        return;
      }
      recordingRef.current = false;
      setRecording(false);
      setRecordStartedAt(null);
      recordStartedAtRef.current = null;
      setTorch(false);
      if (!result?.uri) throw new Error("empty recording");
      let fileSize = recordProgressRef.current.fileSize;
      try {
        const info = await FileSystem.getInfoAsync(result.uri);
        if (info.exists && typeof info.size === "number" && info.size > 0) {
          fileSize = info.size;
        }
      } catch {
        // Keep the last native progress sample if the stat fails.
      }
      if (!mountedRef.current) {
        deleteTempCapture(result.uri);
        return;
      }
      if (recordTooLargeRef.current || isCameraCaptureTooLarge(fileSize)) {
        deleteTempCapture(result.uri);
        setRecordDuration(0);
        setError(t("camera.videoTooLarge"));
        return;
      }
      const duration = recordingDurationSeconds({
        reportedSeconds: recordProgressRef.current.duration,
        startedAtMs: startedAt,
        stoppedAtMs: stoppedAt,
      });
      setPendingCapture({
        capture: videoCapture(
          {
            uri: result.uri,
            ...(fileSize ? { fileSize } : {}),
          },
          stoppedAt,
          duration,
        ),
        kind: "video",
      });
      setRecordDuration(0);
    } catch {
      if (mountedRef.current) {
        recordingRef.current = false;
        setRecording(false);
        setRecordStartedAt(null);
        recordStartedAtRef.current = null;
        setTorch(false);
        setRecordDuration(0);
        setError(t("camera.recordFailed"));
      }
    }
  }, [setPendingCapture, t]);

  const startRecording = useCallback(async () => {
    if (
      !ready ||
      mountError ||
      busyRef.current ||
      recordingRef.current ||
      pending ||
      !cameraRef.current
    ) {
      return;
    }
    busyRef.current = true;
    setError(null);
    tapMedium();
    let mic = Boolean(micPermission?.granted);
    if (!mic) {
      mic = await ensureMicrophone();
      if (!mountedRef.current) {
        busyRef.current = false;
        return;
      }
    }
    if (mic !== micAllowed) {
      // `mute` is a native prop read when record() is called; arm the
      // recording and let the effect start it once the prop has committed.
      setMicAllowed(mic);
      setPendingRecordMute(mic);
      return;
    }
    await beginRecordingNow();
  }, [
    beginRecordingNow,
    ensureMicrophone,
    micAllowed,
    micPermission?.granted,
    mountError,
    pending,
    ready,
  ]);

  useEffect(() => {
    if (pendingRecordMute === null) return;
    if (micAllowed !== pendingRecordMute) return;
    setPendingRecordMute(null);
    if (finishedRef.current || !mountedRef.current) {
      busyRef.current = false;
      return;
    }
    void beginRecordingNow();
  }, [beginRecordingNow, micAllowed, pendingRecordMute]);

  // Smooth local clock while recording; native progress events refine it.
  useEffect(() => {
    if (!recording || recordStartedAt === null) return;
    const tick = () => {
      if (!mountedRef.current) return;
      setRecordDuration(recordingElapsed(recordStartedAt, Date.now()));
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [recording, recordStartedAt]);

  const onRecordingProgress = useCallback(
    (event: { duration: number; fileSize: number }) => {
      recordProgressRef.current = {
        duration: event.duration,
        fileSize: event.fileSize,
      };
      if (mountedRef.current && Number.isFinite(event.duration)) {
        setRecordDuration(event.duration);
      }
      if (
        recordingRef.current &&
        shouldAbortRecordingForSize(event.fileSize, recordAbortRef.current)
      ) {
        recordAbortRef.current = true;
        recordTooLargeRef.current = true;
        stopRecording();
      }
    },
    [stopRecording],
  );

  const openSystemCamera = useCallback(async () => {
    if (
      recordingRef.current ||
      busyRef.current ||
      pickingRef.current ||
      confirmingRef.current
    ) {
      return;
    }
    pickingRef.current = true;
    tapLight();
    try {
      const asset = await pickCameraImage();
      if (!mountedRef.current || !asset) return;
      setError(null);
      setPendingCapture({
        capture: uploadAssetToCameraCapture(asset),
        kind: "photo",
        archived: true,
      });
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error ? cause.message : t("camera.captureFailed"),
        );
      }
    } finally {
      pickingRef.current = false;
    }
  }, [setPendingCapture, t]);

  const openGallery = useCallback(async () => {
    if (
      recordingRef.current ||
      busyRef.current ||
      pickingRef.current ||
      confirmingRef.current
    ) {
      return;
    }
    pickingRef.current = true;
    tapLight();
    try {
      const assets = await openGalleryPicker(galleryLimit);
      if (!mountedRef.current) return;
      if (assets.length === 0) return;
      // The picker already popped itself; wait for its transition to finish.
      await new Promise((resolve) => setTimeout(resolve, GALLERY_RETURN_MS));
      if (!mountedRef.current) return;
      finish(assets);
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error ? cause.message : t("camera.captureFailed"),
        );
      }
    } finally {
      pickingRef.current = false;
    }
  }, [finish, galleryLimit, t]);

  const discardPending = useCallback(() => {
    if (confirmingRef.current) return;
    tapLight();
    if (pendingRef.current) {
      deleteTempCapture(pendingRef.current.capture.uri);
    }
    setPendingCapture(null);
    setError(null);
  }, [setPendingCapture]);

  const confirmPending = useCallback(async () => {
    if (!pending || confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    tapMedium();
    try {
      // Same best-effort gallery copy the old system-camera flow made; a
      // denied gallery write never blocks the attachment. The system camera
      // picker already archived its own shot.
      if (!pending.archived) await archiveCapturedMedia(pending.capture.uri);
    } catch {
      // Best effort only.
    }
    if (!mountedRef.current) return;
    confirmingRef.current = false;
    // The composer owns the returned asset's temp file from here on: clear
    // the review ref without deleting it.
    pendingRef.current = null;
    finish([captureToUploadAsset(pending.capture)]);
  }, [finish, pending]);

  const retryMount = useCallback(() => {
    tapLight();
    setMountError(false);
    setReady(false);
    setError(null);
    setCameraKey((key) => key + 1);
  }, []);

  const openSettings = useCallback(() => {
    void Linking.openSettings().catch(() => {});
  }, []);

  /* ---------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ---------------------------------------------------------------------- */

  const insetsStyle = {
    paddingTop: insets.top + 10,
    paddingBottom: insets.bottom + 18,
  };

  if (access !== "granted") {
    const checking = access === "checking";
    const blocked = access === "blocked";
    return (
      <View style={[styles.root, styles.permissionRoot]}>
        <View style={[styles.permissionHeader, { paddingTop: insets.top + 10 }]}>
          <IconButton
            icon="close"
            label={t("common.close")}
            color={WHITE}
            onPress={closeCamera}
          />
        </View>
        <View style={styles.permissionBody}>
          {checking ? (
            <ActivityIndicator color={WHITE} />
          ) : (
            <>
              <View style={styles.permissionBadge}>
                <Icon name="camera" size={30} color={WHITE} />
              </View>
              <AppText variant="title" color={WHITE} style={styles.centerText}>
                {access === "unsupported"
                  ? t("camera.unavailableTitle")
                  : t("camera.permissionTitle")}
              </AppText>
              <AppText variant="body" color={MUTED_ON_DARK} style={styles.centerText}>
                {access === "unsupported"
                  ? t("camera.unavailableBody")
                  : blocked
                    ? t("camera.permissionDenied")
                    : t("camera.permissionBody")}
              </AppText>
              {blocked ? (
                <Button
                  variant="solid"
                  icon="settings"
                  onPress={openSettings}
                  style={styles.permissionButton}
                >
                  {t("picker.openSettings")}
                </Button>
              ) : access === "request" ? (
                <Button
                  variant="solid"
                  icon="camera"
                  onPress={() => {
                    tapLight();
                    void requestCameraPermission().catch(() => {});
                  }}
                  style={styles.permissionButton}
                >
                  {t("media.picker.allowAccess")}
                </Button>
              ) : null}
            </>
          )}
        </View>
      </View>
    );
  }

  if (mountError) {
    return (
      <View style={[styles.root, styles.permissionRoot]}>
        <View style={[styles.permissionHeader, { paddingTop: insets.top + 10 }]}>
          <IconButton
            icon="close"
            label={t("common.close")}
            color={WHITE}
            onPress={closeCamera}
          />
        </View>
        <View style={styles.permissionBody}>
          <View style={styles.permissionBadge}>
            <Icon name="alert" size={28} color={WHITE} />
          </View>
          <AppText variant="title" color={WHITE} style={styles.centerText}>
            {t("camera.unavailableTitle")}
          </AppText>
          <AppText variant="body" color={MUTED_ON_DARK} style={styles.centerText}>
            {t("camera.mountFailed")}
          </AppText>
          <View style={styles.errorActions}>
            <Button variant="outline" onPress={closeCamera}>
              {t("common.close")}
            </Button>
            <Button variant="solid" icon="retry" onPress={retryMount}>
              {t("common.retry")}
            </Button>
          </View>
        </View>
      </View>
    );
  }

  const elapsed = Math.min(
    CAMERA_MAX_VIDEO_SECONDS,
    recording ? recordDuration : 0,
  );
  const progress = recordingProgress(elapsed);
  const micBlocked =
    Boolean(micPermission) &&
    !micPermission?.granted &&
    micPermission?.canAskAgain === false;
  const showMicNotice =
    mode === "video" &&
    !pending &&
    Boolean(micPermission) &&
    !micPermission?.granted &&
    micPermission?.status !== "undetermined";

  const flashIcon = flash === "off" ? "flashOff" : "flash";
  const flashLabel =
    flash === "off"
      ? t("camera.flashOff")
      : flash === "auto"
        ? t("camera.flashAuto")
        : t("camera.flashOn");
  const lensChips =
    shouldLoadCameraLenses(Platform.OS, facing) &&
    mode === "photo" &&
    !recording
      ? cameraLensChips(lenses)
      : [];
  const lightLabel =
    mode === "photo"
      ? flashLabel
      : torch
        ? t("camera.torchOn")
        : t("camera.torchOff");
  const lightDisabled = mode === "video" && facing === "front";

  return (
    <View style={styles.root}>
      <GestureDetector gesture={pinch}>
        <View style={styles.preview}>
          <View
            style={[
              styles.cameraFrame,
              { width: frame.width, height: frame.height },
            ]}
          >
            <CameraView
              key={cameraKey}
              ref={cameraRef}
              style={StyleSheet.absoluteFill}
              facing={facing}
              mode={mode === "video" ? "video" : "picture"}
              flash={mode === "photo" ? (flash as FlashMode) : "off"}
              enableTorch={mode === "video" && facing === "back" && torch}
              zoom={zoom}
              ratio="4:3"
              pictureSize={pictureSize}
              selectedLens={
                shouldLoadCameraLenses(Platform.OS, facing)
                  ? selectedLens
                  : undefined
              }
              videoQuality="720p"
              mute={!micAllowed}
              active={isFocused && !pending}
              onCameraReady={() => setReady(true)}
              onMountError={() => setMountError(true)}
              onAvailableLensesChanged={(event) => {
                if (
                  mountedRef.current &&
                  shouldLoadCameraLenses(Platform.OS, facing)
                ) {
                  setLenses(event.lenses ?? []);
                }
              }}
              onRecordingProgress={onRecordingProgress}
            />

            {grid && !pending ? (
              <View pointerEvents="none" style={styles.grid}>
                <View style={[styles.gridLineV, { left: "33.33%" }]} />
                <View style={[styles.gridLineV, { left: "66.66%" }]} />
                <View style={[styles.gridLineH, { top: "33.33%" }]} />
                <View style={[styles.gridLineH, { top: "66.66%" }]} />
              </View>
            ) : null}

            {!ready && !pending ? (
              <View style={styles.readyOverlay} pointerEvents="none">
                <ActivityIndicator color={WHITE} />
              </View>
            ) : null}
          </View>
        </View>
      </GestureDetector>

      {!pending ? (
        <>
          <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
            <View style={styles.topSide}>
              <IconButton
                icon="close"
                label={t("common.close")}
                color={WHITE}
                onPress={closeCamera}
                style={styles.darkCircle}
              />
            </View>
            <View style={styles.topCenter}>
              {recording ? (
                <View style={styles.recordingPill}>
                  <View style={styles.recordingDot} />
                  <AppText
                    variant="label"
                    color={WHITE}
                    accessibilityLabel={`${t("composer.recording")} ${formatRecordingTime(elapsed)}`}
                    style={styles.timerText}
                  >
                    {formatRecordingTime(elapsed)} /{" "}
                    {formatRecordingTime(CAMERA_MAX_VIDEO_SECONDS)}
                  </AppText>
                </View>
              ) : null}
            </View>
            <View style={[styles.topSide, styles.topRight]}>
              <IconButton
                icon={mode === "photo" ? flashIcon : torch ? "flash" : "flashOff"}
                label={lightLabel}
                color={WHITE}
                onPress={cycleLight}
                disabled={lightDisabled || recording}
                style={styles.darkCircle}
              />
              <IconButton
                icon="grid"
                label={grid ? t("camera.gridOff") : t("camera.gridOn")}
                color={grid ? WHITE : MUTED_ON_DARK}
                onPress={toggleGrid}
                disabled={recording}
                style={[styles.darkCircle, grid ? styles.darkCircleActive : null]}
              />
            </View>
          </View>

          {showMicNotice ? (
            <View style={[styles.banner, { top: insets.top + 68 }]}>
              <AppText variant="micro" color={WHITE} style={styles.bannerText}>
                {micBlocked ? t("camera.micDenied") : t("camera.micOff")}
              </AppText>
              {micBlocked ? (
                <Pressable
                  onPress={openSettings}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.bannerAction,
                    pressed ? { opacity: 0.7 } : null,
                  ]}
                >
                  <AppText variant="micro" color={WHITE} style={styles.bannerActionText}>
                    {t("picker.openSettings")}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {error ? (
            <View style={[styles.banner, { top: insets.top + 68 }]}>
              <AppText variant="micro" color={WHITE} style={styles.bannerText}>
                {error}
              </AppText>
              <Pressable
                onPress={() => setError(null)}
                accessibilityRole="button"
                accessibilityLabel={t("common.dismiss")}
                style={({ pressed }) => [
                  styles.bannerAction,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <Icon name="close" size={15} color={WHITE} />
              </Pressable>
            </View>
          ) : null}

          {zoom > 0.02 && !recording ? (
            <View style={[styles.zoomChipWrap, { top: insets.top + 68 }]}>
              <Pressable
                onPress={() => {
                  tapLight();
                  resetZoom();
                }}
                accessibilityRole="button"
                accessibilityLabel={t("camera.zoomReset")}
                style={({ pressed }) => [
                  styles.zoomChip,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <AppText variant="micro" color={WHITE} style={styles.zoomChipText}>
                  {t("camera.zoomReset")}
                </AppText>
              </Pressable>
            </View>
          ) : null}

          <View style={[styles.bottomBar, insetsStyle]}>
            {mode === "photo" && !recording ? (
              <View style={styles.quickRow}>
                {lensChips.map((chip) => {
                  const active =
                    selectedLens === chip.deviceType ||
                    (!selectedLens && chip.id === "wide");
                  return (
                    <Pressable
                      key={chip.id}
                      onPress={() => {
                        tapLight();
                        setSelectedLens(chip.deviceType);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={t(chip.accessibilityKey)}
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.quickChip,
                        active ? styles.quickChipActive : null,
                        pressed ? { opacity: 0.75 } : null,
                      ]}
                    >
                      <AppText
                        variant="micro"
                        color={active ? BLACK : WHITE}
                      >
                        {chip.label}
                      </AppText>
                    </Pressable>
                  );
                })}
                <Pressable
                  onPress={() => void openSystemCamera()}
                  disabled={photoBusy}
                  accessibilityRole="button"
                  accessibilityLabel={t("camera.systemCamera")}
                  accessibilityHint={t("camera.systemCameraHint")}
                  accessibilityState={{ disabled: photoBusy }}
                  style={({ pressed }) => [
                    styles.quickChip,
                    styles.systemCameraChip,
                    pressed ? { opacity: 0.75 } : null,
                    photoBusy ? { opacity: 0.4 } : null,
                  ]}
                >
                  <Icon name="camera" size={15} color={WHITE} />
                  <AppText variant="micro" color={WHITE}>
                    {t("camera.systemCamera")}
                  </AppText>
                </Pressable>
              </View>
            ) : null}
            {mode === "video" ? (
              <View style={styles.timerRow}>
                <AppText variant="label" color={WHITE} style={styles.timerText}>
                  {formatRecordingTime(elapsed)} /{" "}
                  {formatRecordingTime(CAMERA_MAX_VIDEO_SECONDS)}
                </AppText>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.round(progress * 100)}%`,
                        backgroundColor: recording ? RECORD_RED : WHITE,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {!recording ? (
              <View style={styles.modeRow}>
                <Pressable
                  onPress={() => chooseMode("photo")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === "photo" }}
                  style={[
                    styles.modePill,
                    mode === "photo" ? styles.modePillActive : null,
                  ]}
                >
                  <AppText
                    variant="label"
                    color={mode === "photo" ? BLACK : MUTED_ON_DARK}
                  >
                    {t("composer.photo")}
                  </AppText>
                </Pressable>
                <Pressable
                  onPress={() => chooseMode("video")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === "video" }}
                  style={[
                    styles.modePill,
                    mode === "video" ? styles.modePillActive : null,
                  ]}
                >
                  <AppText
                    variant="label"
                    color={mode === "video" ? BLACK : MUTED_ON_DARK}
                  >
                    {t("media.kind.video")}
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.controlRow}>
              <Pressable
                onPress={() => void openGallery()}
                disabled={recording || photoBusy}
                accessibilityRole="button"
                accessibilityLabel={t("camera.gallery")}
                accessibilityState={{ disabled: recording || photoBusy }}
                style={({ pressed }) => [
                  styles.sideButton,
                  pressed ? { opacity: 0.65 } : null,
                  recording || photoBusy ? { opacity: 0.35 } : null,
                ]}
              >
                <Icon name="image" size={22} color={WHITE} />
                <AppText variant="micro" color={WHITE} style={styles.sideLabel}>
                  {t("camera.gallery")}
                </AppText>
              </Pressable>

              <Pressable
                onPress={() => {
                  if (mode === "photo") void takePhoto();
                  else if (recordingRef.current) stopRecording();
                  else void startRecording();
                }}
                disabled={
                  mode === "photo"
                    ? !ready || photoBusy
                    : !ready && !recording
                }
                accessibilityRole="button"
                accessibilityLabel={
                  mode === "photo"
                    ? t("camera.takePhoto")
                    : recording
                      ? t("camera.stopRecording")
                      : t("camera.startRecording")
                }
                accessibilityState={{
                  disabled:
                    mode === "photo"
                      ? !ready || photoBusy
                      : !ready && !recording,
                  busy: photoBusy,
                }}
                style={({ pressed }) => [
                  styles.shutterHit,
                  pressed ? { opacity: 0.8 } : null,
                ]}
              >
                {mode === "photo" ? (
                  <View style={styles.shutterOuter}>
                    {photoBusy ? (
                      <ActivityIndicator color={BLACK} />
                    ) : (
                      <View style={styles.shutterInner} />
                    )}
                  </View>
                ) : (
                  <View
                    style={[
                      styles.recordOuter,
                      recording ? styles.recordOuterActive : null,
                    ]}
                  >
                    <View
                      style={[
                        styles.recordInner,
                        recording ? styles.recordStop : null,
                      ]}
                    />
                  </View>
                )}
              </Pressable>

              <Pressable
                onPress={flipCamera}
                disabled={recording || photoBusy}
                accessibilityRole="button"
                accessibilityLabel={t("camera.flip")}
                accessibilityState={{ disabled: recording || photoBusy }}
                style={({ pressed }) => [
                  styles.sideButton,
                  pressed ? { opacity: 0.65 } : null,
                  recording || photoBusy ? { opacity: 0.35 } : null,
                ]}
              >
                <View style={styles.sideIconCircle}>
                  <Icon name="flip" size={22} color={WHITE} />
                </View>
                <AppText variant="micro" color={WHITE} style={styles.sideLabel}>
                  {t("camera.flip")}
                </AppText>
              </Pressable>
            </View>
          </View>
        </>
      ) : null}

      {pending ? (
        <View style={styles.review}>
          {pending.kind === "photo" ? (
            <Image
              source={{ uri: pending.capture.uri }}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View style={StyleSheet.absoluteFill}>
              <GalleryVideoThumb uri={pending.capture.uri} />
              <View style={styles.reviewVideoBadge}>
                <Icon name="video" size={18} color={WHITE} />
                <AppText variant="label" color={WHITE}>
                  {formatRecordingTime(pending.capture.duration ?? 0)}
                </AppText>
              </View>
            </View>
          )}

          <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
            <IconButton
              icon="close"
              label={t("common.close")}
              color={WHITE}
              onPress={closeCamera}
              disabled={confirming}
              style={styles.darkCircle}
            />
          </View>

          <View style={[styles.reviewActions, insetsStyle]}>
            <Button
              variant="outline"
              onPress={discardPending}
              disabled={confirming}
              style={styles.reviewButton}
            >
              <AppText variant="button" color={WHITE}>
                {t("camera.retake")}
              </AppText>
            </Button>
            <Pressable
              onPress={() => void confirmPending()}
              disabled={confirming}
              accessibilityRole="button"
              accessibilityLabel={
                pending.kind === "photo"
                  ? t("camera.usePhoto")
                  : t("camera.useVideo")
              }
              accessibilityState={{ disabled: confirming, busy: confirming }}
              style={({ pressed }) => [
                styles.reviewUse,
                pressed ? { opacity: 0.82 } : null,
                confirming ? { opacity: 0.7 } : null,
              ]}
            >
              {confirming ? (
                <ActivityIndicator color={BLACK} />
              ) : (
                <>
                  <Icon name="check" size={18} color={BLACK} />
                  <AppText variant="button" color={BLACK}>
                    {pending.kind === "photo"
                      ? t("camera.usePhoto")
                      : t("camera.useVideo")}
                  </AppText>
                </>
              )}
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BLACK,
  },
  preview: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: BLACK,
  },
  cameraFrame: {
    overflow: "hidden",
    backgroundColor: BLACK,
  },
  grid: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  gridLineV: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.35)",
  },
  gridLineH: {
    position: "absolute",
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.35)",
  },
  readyOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.25)",
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  topSide: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  topRight: {
    justifyContent: "flex-end",
  },
  topCenter: {
    alignItems: "center",
    justifyContent: "center",
  },
  darkCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: SURFACE_ON_DARK,
    alignItems: "center",
    justifyContent: "center",
  },
  darkCircleActive: {
    backgroundColor: "rgba(255,255,255,0.22)",
  },
  recordingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: SURFACE_ON_DARK,
  },
  recordingDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: RECORD_RED,
  },
  timerText: {
    fontVariant: ["tabular-nums"],
  },
  banner: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.68)",
  },
  bannerText: {
    flex: 1,
  },
  bannerAction: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  bannerActionText: {
    color: WHITE,
  },
  zoomChipWrap: {
    position: "absolute",
    right: 16,
  },
  zoomChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: SURFACE_ON_DARK,
  },
  zoomChipText: {
    color: WHITE,
  },
  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    gap: 16,
  },
  timerRow: {
    alignItems: "center",
    gap: 8,
  },
  progressTrack: {
    width: "100%",
    height: 3,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  progressFill: {
    height: "100%",
    borderRadius: 2,
  },
  quickRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  quickChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: SURFACE_ON_DARK,
  },
  quickChipActive: {
    backgroundColor: WHITE,
  },
  systemCameraChip: {
    paddingHorizontal: 14,
  },
  modeRow: {
    flexDirection: "row",
    alignSelf: "center",
    padding: 3,
    borderRadius: 999,
    backgroundColor: SURFACE_ON_DARK,
    gap: 4,
  },
  modePill: {
    minWidth: 88,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  modePillActive: {
    backgroundColor: WHITE,
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sideButton: {
    width: 76,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  sideIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE_ON_DARK,
  },
  sideLabel: {
    color: WHITE,
    textAlign: "center",
  },
  shutterHit: {
    width: 84,
    height: 84,
    alignItems: "center",
    justifyContent: "center",
  },
  shutterOuter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: WHITE,
    alignItems: "center",
    justifyContent: "center",
  },
  shutterInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: WHITE,
  },
  recordOuter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: WHITE,
    alignItems: "center",
    justifyContent: "center",
  },
  recordOuterActive: {
    borderColor: "rgba(255,255,255,0.55)",
  },
  recordInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: RECORD_RED,
  },
  recordStop: {
    width: 30,
    height: 30,
    borderRadius: 6,
  },
  review: {
    ...StyleSheet.absoluteFill,
    backgroundColor: BLACK,
  },
  reviewVideoBadge: {
    position: "absolute",
    alignSelf: "center",
    bottom: 150,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: SURFACE_ON_DARK,
  },
  reviewActions: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  reviewButton: {
    flex: 1,
    borderColor: WHITE,
  },
  reviewUse: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 18,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: WHITE,
  },
  permissionRoot: {
    backgroundColor: "#111111",
  },
  permissionHeader: {
    paddingHorizontal: 18,
  },
  permissionBody: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 14,
  },
  permissionBadge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
    marginBottom: 4,
  },
  centerText: {
    textAlign: "center",
  },
  permissionButton: {
    marginTop: 8,
    minWidth: 180,
  },
  errorActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
});
