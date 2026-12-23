/**
 * The bridge between the composer and the full-screen in-app camera.
 *
 * `openCameraCapture(limit)` resolves with the same `UploadAsset[]` the
 * gallery picker returns — an empty array when the user closes the camera
 * without capturing — so the composer's upload loop does not change at all.
 * The camera screen calls `takeCameraResult` once; the promise is dropped on
 * unmount otherwise.
 *
 * Only one camera modal can be pending: a second call while the first is
 * still open joins the same promise instead of pushing a stacked screen (and
 * dropping the first capture).
 *
 * Web keeps the system camera through `pickCameraImage`: CameraView's web
 * capture returns a data URL that the native upload path cannot send as a
 * file, and the route is native-only.
 */

import { Platform } from "react-native";
import { router } from "expo-router";

import { pickCameraImage } from "./media";
import type { UploadAsset } from "./types";

export type CameraRouteResult = UploadAsset[];

interface PendingCamera {
  promise: Promise<CameraRouteResult>;
  resolve: (assets: CameraRouteResult) => void;
}

let pending: PendingCamera | null = null;

export function openCameraCapture(limit: number): Promise<CameraRouteResult> {
  if (Platform.OS === "web") {
    return pickCameraImage().then((asset) => (asset ? [asset] : []));
  }

  if (pending) return pending.promise;

  const room = Math.max(1, Math.floor(limit));
  let resolve!: (assets: CameraRouteResult) => void;
  const promise = new Promise<CameraRouteResult>((next) => {
    resolve = next;
  });
  pending = { promise, resolve };
  try {
    router.push({ pathname: "/camera", params: { limit: String(room) } });
  } catch {
    // A synchronous navigation failure must not strand the caller's promise
    // or block future camera opens: settle as a cancel and clear the slot.
    pending = null;
    resolve([]);
  }
  return promise;
}

/** Called by the camera screen; `null` behaves like a cancel. */
export function takeCameraResult(assets: CameraRouteResult | null): void {
  const current = pending;
  pending = null;
  current?.resolve(assets ?? []);
}
