/**
 * The tiny bridge between the composer and the full-screen gallery.
 *
 * `openGalleryPicker(limit)` resolves with the same `UploadAsset[]` the system
 * picker used to return — an empty array when the user closes or backs out —
 * so the composer's upload loop does not change at all. The picker screen
 * calls `takePickerResult` once; the promise is dropped on unmount otherwise.
 *
 * Web keeps the system picker: `expo-media-library` has no web media store, and
 * a file input is what the export expects.
 */

import { Platform } from "react-native";
import { router } from "expo-router";

import { pickImages } from "./media";
import type { UploadAsset } from "./types";

let pending: ((assets: UploadAsset[]) => void) | null = null;

export function openGalleryPicker(limit: number): Promise<UploadAsset[]> {
  if (Platform.OS === "web") return pickImages(limit);

  // Opening twice would leave the first promise hanging; the route only ever
  // has one result queue.
  settlePending([]);

  const room = Math.max(1, Math.floor(limit));
  return new Promise<UploadAsset[]>((resolve) => {
    pending = resolve;
    router.push({ pathname: "/picker", params: { limit: String(room) } });
  });
}

/** Called by the picker screen; `null` behaves like a cancel. */
export function takePickerResult(assets: UploadAsset[] | null): void {
  settlePending(assets ?? []);
}

function settlePending(assets: UploadAsset[]) {
  const resolve = pending;
  pending = null;
  resolve?.(assets);
}
