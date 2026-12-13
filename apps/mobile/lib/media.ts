/**
 * Media helpers. Thumbnails and full images authenticate with an
 * Authorization header (expo-image supports headers on native). Anything that
 * cannot stream through expo-image is downloaded to the cache on demand.
 */

import { Platform } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { api } from "./api";
import type { UploadAsset } from "./types";

export function kindForMime(mime: string): MediaKind {
  const type = mime.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

function extensionFor(mime: string): string {
  if (mime.includes("jpeg")) return "jpg";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("mp3")) return "mp3";
  if (mime.includes("pdf")) return "pdf";
  return "bin";
}

/**
 * Open the system picker for one or more photos. `quality: 1` uses the raw
 * exporter, so a photo is not recompressed on the way in. Android's picker
 * hands back a still for a motion photo (Live Photos are iOS-only), which is
 * exactly what WhatsApp sends from an Android phone.
 */
export async function pickImages(limit = 10): Promise<UploadAsset[]> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Photo access is off. Enable it in system settings to attach a photo.");
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "livePhotos"],
    quality: 1,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    orderedSelection: true,
    exif: false,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => {
    const mime = asset.mimeType ?? "image/jpeg";
    return {
      uri: asset.uri,
      name: asset.fileName ?? `photo-${Date.now()}.${extensionFor(mime)}`,
      type: mime,
      ...(asset.fileSize ? { size: asset.fileSize } : {}),
      ...(asset.file ? { file: asset.file } : {}),
    };
  });
}

/** Take one photo with the system camera. */
export async function pickCameraImage(): Promise<UploadAsset | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Camera access is off. Enable it in system settings to take a photo.");
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 1,
    exif: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  const mime = asset.mimeType ?? "image/jpeg";
  return {
    uri: asset.uri,
    name: asset.fileName ?? `photo-${Date.now()}.${extensionFor(mime)}`,
    type: mime,
    ...(asset.fileSize ? { size: asset.fileSize } : {}),
    ...(asset.file ? { file: asset.file } : {}),
  };
}

export async function pickDocument(): Promise<UploadAsset | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "*/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  return {
    uri: asset.uri,
    name: asset.name,
    type: asset.mimeType ?? "application/octet-stream",
    ...(asset.size ? { size: asset.size } : {}),
    ...(asset.file ? { file: asset.file } : {}),
  };
}

/** Pick an audio file to send as a voice note (no recorder dependency). */
export async function pickAudio(): Promise<UploadAsset | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "audio/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  return {
    uri: asset.uri,
    name: asset.name,
    type: asset.mimeType ?? "audio/mpeg",
    ...(asset.size ? { size: asset.size } : {}),
  };
}

export async function uploadAsset(
  asset: UploadAsset,
  options: {
    viewOnce?: boolean;
    kind?: MediaKind;
    onProgress?: (percent: number) => void;
  } = {},
): Promise<MediaRef> {
  return api.uploadMedia(asset, {
    kind: options.kind ?? kindForMime(asset.type),
    ...(options.viewOnce ? { viewOnce: true } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  });
}

export function imageSource(
  mediaId: string,
  options: { thumbnail?: boolean; reveal?: boolean; open?: boolean } = {},
): { uri: string; headers: Record<string, string> } {
  return {
    uri: api.mediaUri(mediaId, options),
    headers: api.mediaHeaders(),
  };
}

/** Web cannot send headers from an <Image>; fetch an object URL instead. */
export async function fetchMediaObjectUrl(
  mediaId: string,
  options: { thumbnail?: boolean; reveal?: boolean; open?: boolean } = {},
): Promise<string> {
  const response = await fetch(api.mediaUri(mediaId, options), {
    headers: api.mediaHeaders(),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 410
        ? "This view-once media has already been opened."
        : "The media could not be loaded.",
    );
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

/**
 * Download to the cache directory so another app can open it. Used for
 * documents, audio and video, where an inline player is not guaranteed.
 */
export async function downloadMedia(
  media: MediaRef,
  options: {
    reveal?: boolean;
    /** `true` spends a view-once message's single view; only the commit sends it. */
    open?: boolean;
    /** Called with 0..1 while bytes land, so the card can show real progress. */
    onProgress?: (fraction: number) => void;
  } = {},
): Promise<string> {
  if (Platform.OS === "web") {
    options.onProgress?.(0);
    const uri = await fetchMediaObjectUrl(media.id, options);
    options.onProgress?.(1);
    return uri;
  }
  const directory = FileSystem.cacheDirectory;
  if (!directory) throw new Error("This device has no cache directory.");
  const safeName = (media.file_name ?? `${media.id}.${extensionFor(media.mime_type)}`)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-80);
  const target = `${directory}${media.id}-${safeName}`;
  const info = await FileSystem.getInfoAsync(target);
  if (info.exists) {
    options.onProgress?.(1);
    return target;
  }

  const resumable = FileSystem.createDownloadResumable(
    api.mediaUri(media.id, options),
    target,
    { headers: api.mediaHeaders() },
    (progress) => {
      if (progress.totalBytesExpectedToWrite > 0) {
        options.onProgress?.(
          Math.min(
            1,
            progress.totalBytesWritten / progress.totalBytesExpectedToWrite,
          ),
        );
      }
    },
  );

  const result = await resumable.downloadAsync();
  if (!result) {
    throw new Error("The download was interrupted.");
  }
  if (result.status !== 200) {
    throw new Error(
      result.status === 410
        ? "This view-once media has already been opened."
        : "The media could not be downloaded.",
    );
  }
  options.onProgress?.(1);
  return result.uri;
}
