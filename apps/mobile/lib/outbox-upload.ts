/**
 * Pure translation from a persisted outbox media record to the same upload
 * asset/options shape the online composer uses, so offline/retried uploads go
 * through `prepareUploadAsset` + `uploadAsset` (JPEG conversion/resize,
 * view_once, voice_note, dimensions, duration).
 */

import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { prepareUploadAsset, uploadAsset } from "./media";
import { normalizeWaveformPeaks } from "./recording";
import type {
  OutboxLocalMediaMarker,
  OutboxMedia,
  OutboxMediaInput,
} from "./outbox";
import type { UploadAsset } from "./types";

export type OutboxUploadableMedia = Pick<
  OutboxMedia,
  | "local_uri"
  | "file_name"
  | "mime"
  | "size_bytes"
  | "width"
  | "height"
  | "duration_ms"
  | "waveform"
  | "kind"
  | "view_once"
  | "voice_note"
  | "convert_images_to_jpeg"
>;

export function outboxUploadAsset(media: OutboxUploadableMedia): UploadAsset {
  const waveform = normalizeWaveformPeaks(media.waveform);
  return {
    uri: media.local_uri,
    name: media.file_name || "attachment",
    type: media.mime || "application/octet-stream",
    ...(typeof media.size_bytes === "number" && media.size_bytes > 0
      ? { size: media.size_bytes }
      : {}),
    ...(typeof media.width === "number" ? { width: media.width } : {}),
    ...(typeof media.height === "number" ? { height: media.height } : {}),
    ...(typeof media.duration_ms === "number"
      ? { durationMs: media.duration_ms }
      : {}),
    ...(waveform.length > 0 ? { waveform } : {}),
  };
}

export interface OutboxUploadOptions {
  kind: MediaKind;
  viewOnce?: boolean;
  voiceNote?: boolean;
  convertImagesToJpeg?: boolean;
}

export function outboxUploadOptions(
  media: Pick<
    OutboxMedia,
    "kind" | "view_once" | "voice_note" | "convert_images_to_jpeg"
  >,
): OutboxUploadOptions {
  const kind: MediaKind = media.kind === "voice" ? "audio" : media.kind;
  return {
    kind,
    ...(media.view_once ? { viewOnce: true } : {}),
    ...(media.voice_note || media.kind === "voice" ? { voiceNote: true } : {}),
    ...(media.convert_images_to_jpeg === true
      ? { convertImagesToJpeg: true }
      : {}),
  };
}

export async function uploadOutboxMedia(media: OutboxUploadableMedia): Promise<MediaRef> {
  return uploadAsset(outboxUploadAsset(media), outboxUploadOptions(media));
}

/** Rebuild the composer-style media input for a failed-bubble retry. */
export function outboxLocalMediaInput(
  marker: OutboxLocalMediaMarker,
  viewOnce: boolean = false,
): OutboxMediaInput {
  const voiceNote = marker.voiceNote === true;
  const waveform = normalizeWaveformPeaks(marker.waveform);
  return {
    asset: {
      uri: marker.uri,
      name: marker.name,
      type: marker.mime,
      ...(typeof marker.size === "number" ? { size: marker.size } : {}),
      ...(typeof marker.width === "number" ? { width: marker.width } : {}),
      ...(typeof marker.height === "number" ? { height: marker.height } : {}),
      ...(typeof marker.durationMs === "number"
        ? { durationMs: marker.durationMs }
        : {}),
      ...(waveform.length > 0 ? { waveform } : {}),
    },
    kind: voiceNote ? "voice" : marker.kind,
    file_name: marker.name,
    mime: marker.mime,
    ...(viewOnce || marker.viewOnce ? { view_once: true } : {}),
    ...(voiceNote ? { voice_note: true } : {}),
    ...(typeof marker.width === "number" ? { width: marker.width } : {}),
    ...(typeof marker.height === "number" ? { height: marker.height } : {}),
    ...(typeof marker.durationMs === "number"
      ? { duration_ms: marker.durationMs }
      : {}),
    ...(waveform.length > 0 ? { waveform } : {}),
    ...(typeof marker.size === "number" ? { size_bytes: marker.size } : {}),
  };
}

/**
 * Prepare local assets once at enqueue time so the persisted outbox copy is
 * already the JPEG/resized bytes the upload target needs. Retries then upload
 * the same persisted file without re-encoding.
 */
export async function prepareOutboxMediaInputs(
  inputs: readonly OutboxMediaInput[],
  convertImagesToJpeg: boolean,
): Promise<OutboxMediaInput[]> {
  const preparedInputs: OutboxMediaInput[] = [];
  for (const item of inputs) {
    const asset = item.asset;
    if (!asset) {
      preparedInputs.push(item);
      continue;
    }
    const resolvedKind =
      item.kind === "voice" ? "audio" : (item.media_ref?.kind ?? item.kind);
    const convert =
      (convertImagesToJpeg || item.convert_images_to_jpeg === true) &&
      resolvedKind === "image";
    const prepared = await prepareUploadAsset(asset, resolvedKind, {
      convertImagesToJpeg: convert,
    });
    const converted = prepared.uri !== asset.uri;
    const sizeBytes = converted
      ? undefined
      : (prepared.size ?? item.size_bytes);
    const next: OutboxMediaInput = {
      ...item,
      asset: prepared,
      file_name: prepared.name || item.file_name,
      mime: prepared.type || item.mime,
      ...(typeof prepared.width === "number"
        ? { width: prepared.width }
        : typeof item.width === "number"
          ? { width: item.width }
          : {}),
      ...(typeof prepared.height === "number"
        ? { height: prepared.height }
        : typeof item.height === "number"
          ? { height: item.height }
          : {}),
      ...(typeof prepared.durationMs === "number"
        ? { duration_ms: prepared.durationMs }
        : typeof item.duration_ms === "number"
          ? { duration_ms: item.duration_ms }
          : {}),
      ...(normalizeWaveformPeaks(
        prepared.waveform ?? item.waveform ?? asset.waveform,
      ).length > 0
        ? {
            waveform: normalizeWaveformPeaks(
              prepared.waveform ?? item.waveform ?? asset.waveform,
            ),
          }
        : {}),
      ...(convert ? { convert_images_to_jpeg: true } : {}),
    };
    if (typeof sizeBytes === "number" && sizeBytes > 0) {
      next.size_bytes = sizeBytes;
    } else {
      delete next.size_bytes;
    }
    preparedInputs.push(next);
  }
  return preparedInputs;
}
