/**
 * The bridge between the composer and the full-screen in-app camera.
 *
 * `openCameraCapture(limit)` resolves with the same `UploadAsset[]` the
 * gallery picker returns — an empty array when the user closes the camera
 * without capturing — so the composer's upload loop does not change at all.
 * The camera screen calls `takeCameraResult` once; the promise is dropped on
 * unmount otherwise.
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

let pending: ((assets: CameraRouteResult) => void) | null = null;

export function openCameraCapture(limit: number): Promise<CameraRouteResult> {
  if (Platform.OS === "web") {
    return pickCameraImage().then((asset) => (asset ? [asset] : []));
  }

  // Opening twice would leave the first promise hanging; the route only ever
  // has one result queue.
  settlePending([]);

  const room = Math.max(1, Math.floor(limit));
  return new Promise<CameraRouteResult>((resolve) => {
    pending = resolve;
    router.push({ pathname: "/camera", params: { limit: String(room) } });
  });
}

/** Called by the camera screen; `null` behaves like a cancel. */
export function takeCameraResult(assets: CameraRouteResult | null): void {
  settlePending(assets ?? []);
}

function settlePending(assets: CameraRouteResult) {
  const resolve = pending;
  pending = null;
  resolve?.(assets);
}
