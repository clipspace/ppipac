//Co-created by ai DeepSeek V4.1 Flash 1214
import { randomBytes, randomInt, randomUUID } from "node:crypto";

import type { InstagramClient } from "./client.js";
import { numericInstagramToken } from "./tokens.js";

type Json = Record<string, unknown>;

export type InstagramSendMediaKind = "image" | "video" | "voice" | "audio";

export interface DownloadedOutgoingMedia {
  buffer: Buffer;
  contentType: string;
}

/** A bounded upload failure; never carries response bodies or media bytes. */
export class InstagramMediaUploadError extends Error {
  constructor(
    readonly operation: string,
    readonly statusCode: number,
  ) {
    super(`Instagram media upload failed (${operation}, HTTP ${statusCode})`);
    this.name = "InstagramMediaUploadError";
  }
}

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function stateRecord(ig: InstagramClient): Json {
  return ig.state as unknown as Json;
}

function stateString(ig: InstagramClient, key: string): string {
  const value = stateRecord(ig)[key];
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

function cookie(ig: InstagramClient, name: string): string {
  try {
    const value = ig.state.extractCookieValue(name);
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

/**
 * Headers the FB-domain rupload edge expects. The IG mobile client strips its
 * `X-IG-*` / `Host: i.instagram.com` headers for rupload.facebook.com; reusing
 * the library request stack here returns a misleading 404.
 */
function ruploadHeaders(
  ig: InstagramClient,
  extra: Record<string, string> = {},
): Record<string, string> {
  const userId = cookie(ig, "ds_user_id");
  const authorization =
    stateString(ig, "authorization") || (ig.state as unknown as {
      authorization?: string;
    }).authorization || "";
  const mid = cookie(ig, "mid");
  const rur = cookie(ig, "rur");
  const userAgent =
    stateString(ig, "appUserAgent") || stateString(ig, "userAgent");
  const headers: Record<string, string> = {
    authorization,
    "ig-intended-user-id": userId,
    "ig-u-ds-user-id": userId,
    "accept-encoding": "gzip",
    "accept-language": "en-US",
    priority: "u=6, i",
    "user-agent": userAgent,
    "x-fb-client-ip": "True",
    "x-fb-friendly-name": "undefined:media-upload",
    "x-fb-http-engine": "Tigon/MNS/TCP",
    "x-fb-request-analytics-tags":
      '{"network_tags":{"product":"567067343352427","surface":"undefined","request_category":"media_upload","purpose":"none","retry_attempt":"0"}}',
    "x-fb-rmd": "state=URL_ELIGIBLE",
    "x-fb-server-cluster": "True",
    "x-tigon-is-retry": "False",
    "x-ig-salt-ids": "51052545",
  };
  if (rur !== "") headers["ig-u-rur"] = rur;
  if (mid !== "") headers["x-mid"] = mid;
  return { ...headers, ...extra };
}

function uploadIdString(): string {
  return String(Date.now());
}

async function readMediaId(
  response: Response,
  operation: string,
): Promise<string> {
  if (response.status !== 200) {
    throw new InstagramMediaUploadError(operation, response.status);
  }
  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    throw new InstagramMediaUploadError(operation, response.status);
  }
  const root = asRecord(body);
  const mediaId =
    asId(root?.["media_id"]) ??
    asId(root?.["image_media_id"]) ??
    asId(asRecord(root?.["payload"])?.["media_id"]);
  if (mediaId === null) {
    throw new InstagramMediaUploadError(operation, response.status);
  }
  return mediaId;
}

function fetchSafe(): typeof fetch {
  return globalThis.fetch;
}

async function ruploadFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  return await fetchSafe()(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export interface UploadedInstagramMedia {
  mediaId: string;
  uploadId: string;
}

/**
 * Upload photo bytes to `rupload.facebook.com/messenger_image/`. The caller
 * must pass JPEG bytes; the IG endpoint labels the attachment image/jpeg.
 */
export async function uploadInstagramImage(
  ig: InstagramClient,
  buffer: Buffer,
  timeoutMs = 120_000,
): Promise<UploadedInstagramMedia> {
  const ms = Date.now();
  const entityName = `fb_uploader_${ms}`;
  const url = `https://rupload.facebook.com/messenger_image/${entityName}`;
  const headers = ruploadHeaders(ig, {
    image_type: "FILE_ATTACHMENT",
    "content-type": "application/octet-stream",
    offset: "0",
    "x-entity-length": String(buffer.byteLength),
    "x-entity-name": entityName,
    "x-entity-type": "image/jpeg",
  });
  const response = await ruploadFetch(
    url,
    { method: "POST", headers, body: new Uint8Array(buffer) },
    timeoutMs,
  );
  const mediaId = await readMediaId(response, "upload_image");
  return { mediaId, uploadId: entityName };
}

/**
 * Resumable upload to `rupload.facebook.com/messenger_video/`: GET the current
 * offset, then POST the remaining mp4 bytes and read `media_id`.
 */
export async function uploadInstagramVideo(
  ig: InstagramClient,
  buffer: Buffer,
  timeoutMs = 180_000,
): Promise<UploadedInstagramMedia> {
  const hexId = randomBytes(16).toString("hex");
  const ms = Date.now();
  const size = buffer.byteLength;
  const entityName = `${hexId}-0-${size}-${ms}-${ms}`;
  const uploadId = String(randomInt(100_000_000_000, 999_999_999_999));
  const waterfallId = `${uploadId}_${hexId.slice(0, 12).toUpperCase()}_Mixed_0`;
  const url = `https://rupload.facebook.com/messenger_video/${entityName}`;
  const headers = ruploadHeaders(ig, {
    video_type: "FILE_ATTACHMENT",
    "segment-start-offset": "0",
    "segment-type": "3",
    ephemeral_media_view_mode: "2",
    ig_raven_metadata: "{}",
    x_fb_video_waterfall_id: waterfallId,
  });
  const offsetResponse = await ruploadFetch(
    url,
    { method: "GET", headers },
    Math.min(timeoutMs, 30_000),
  );
  if (offsetResponse.status !== 200) {
    throw new InstagramMediaUploadError(
      "upload_video_offset",
      offsetResponse.status,
    );
  }
  let offset = 0;
  try {
    const parsed = asRecord((await offsetResponse.json()) as unknown);
    const raw = Number(parsed?.["offset"] ?? 0);
    if (Number.isFinite(raw) && raw >= 0) offset = Math.trunc(raw);
  } catch {
    offset = 0;
  }
  if (offset > buffer.byteLength) offset = 0;
  const rest = buffer.subarray(offset);
  const postHeaders = {
    ...headers,
    "content-type": "application/octet-stream",
    offset: String(offset),
    "x-entity-length": String(rest.byteLength),
    "x-entity-name": entityName,
    "x-entity-type": "video/mp4",
  };
  const response = await ruploadFetch(
    url,
    { method: "POST", headers: postHeaders, body: new Uint8Array(rest) },
    timeoutMs,
  );
  const mediaId = await readMediaId(response, "upload_video");
  return { mediaId, uploadId };
}

/**
 * Resumable upload to `rupload.facebook.com/messenger_audio/`. Mirrors the
 * video flow with the audio attachment headers.
 */
export async function uploadInstagramAudio(
  ig: InstagramClient,
  buffer: Buffer,
  timeoutMs = 120_000,
): Promise<UploadedInstagramMedia> {
  const uploadId = uploadIdString();
  const randKey = randomInt(-2_147_483_648, 2_147_483_647);
  const entityName = `${uploadId}_0_${randKey}`;
  const url = `https://rupload.facebook.com/messenger_audio/${entityName}`;
  const headers = ruploadHeaders(ig, { audio_type: "FILE_ATTACHMENT" });
  const offsetResponse = await ruploadFetch(
    url,
    { method: "GET", headers },
    Math.min(timeoutMs, 30_000),
  );
  if (offsetResponse.status !== 200) {
    throw new InstagramMediaUploadError(
      "upload_audio_offset",
      offsetResponse.status,
    );
  }
  let offset = 0;
  try {
    const parsed = asRecord((await offsetResponse.json()) as unknown);
    const raw = Number(parsed?.["offset"] ?? 0);
    if (Number.isFinite(raw) && raw >= 0) offset = Math.trunc(raw);
  } catch {
    offset = 0;
  }
  if (offset > buffer.byteLength) offset = 0;
  const rest = buffer.subarray(offset);
  const postHeaders = {
    ...headers,
    "content-type": "application/octet-stream",
    offset: String(offset),
    "x-entity-length": String(rest.byteLength),
    "x-entity-name": entityName,
    "x-entity-type": "audio/mp4",
  };
  const response = await ruploadFetch(
    url,
    { method: "POST", headers: postHeaders, body: new Uint8Array(rest) },
    timeoutMs,
  );
  const mediaId = await readMediaId(response, "upload_audio");
  return { mediaId, uploadId };
}

export type InstagramBroadcastTarget =
  | string
  | { recipientPeers: string[] };

function commonBroadcastFields(
  ig: InstagramClient,
  target: InstagramBroadcastTarget,
  replyFields: Record<string, string> | null,
  mutationToken: string = numericInstagramToken(),
): Record<string, string> {
  const deviceId = stateString(ig, "deviceId");
  const uuid = stateString(ig, "uuid");
  const csrf = stateString(ig, "cookieCsrfToken");
  const uid = cookie(ig, "ds_user_id");
  return {
    action: "send_item",
    ...(typeof target === "string"
      ? { thread_ids: JSON.stringify([target]) }
      : { recipient_users: JSON.stringify(target.recipientPeers) }),
    client_context: mutationToken,
    mutation_token: mutationToken,
    offline_threading_id: mutationToken,
    device_id: deviceId,
    _uuid: uuid,
    _csrftoken: csrf,
    ...(uid === "" ? {} : { _uid: uid }),
    ...(replyFields ?? {}),
  };
}

async function broadcastMediaRequest(
  ig: InstagramClient,
  options: {
    url: string;
    qs?: Record<string, string>;
    form: Record<string, string>;
    signed?: boolean;
  },
): Promise<unknown> {
  let form: Record<string, unknown> = options.form;
  if (options.signed) {
    const request = ig.request as unknown as {
      sign?: (payload: Record<string, string>) => unknown;
    };
    if (typeof request.sign === "function") {
      form = request.sign(options.form) as Record<string, unknown>;
    }
  }
  const response = await ig.request.send({
    url: options.url,
    method: "POST",
    ...(options.qs === undefined ? {} : { qs: options.qs }),
    form,
  });
  return asRecord(response)?.["body"] ?? response;
}

export async function broadcastInstagramImageAttachment(
  ig: InstagramClient,
  target: InstagramBroadcastTarget,
  mediaId: string,
  replyFields: Record<string, string> | null,
  mutationToken: string = numericInstagramToken(),
): Promise<unknown> {
  const form = {
    ...commonBroadcastFields(ig, target, replyFields, mutationToken),
    attachment_fbid: mediaId,
    allow_full_aspect_ratio: "true",
    is_x_transport_forward: "false",
    is_shh_mode: "0",
    send_attribution: "inbox",
    btt_dual_send: "false",
    is_ae_dual_send: "false",
  };
  return await broadcastMediaRequest(ig, {
    url: "/api/v1/direct_v2/threads/broadcast/photo_attachment/",
    form,
  });
}

export async function broadcastInstagramVideoAttachment(
  ig: InstagramClient,
  target: InstagramBroadcastTarget,
  mediaId: string,
  uploadId: string,
  dimensions: { width: number; height: number; durationMs: number },
  replyFields: Record<string, string> | null,
  mutationToken: string = numericInstagramToken(),
): Promise<unknown> {
  const token = mutationToken;
  const width = Math.max(1, Math.round(dimensions.width || 720));
  const height = Math.max(1, Math.round(dimensions.height || 1280));
  const durationSec = Math.max(
    0.1,
    Math.round(((dimensions.durationMs || 1_000) / 1_000) * 10) / 10,
  );
  const form: Record<string, string> = {
    ...commonBroadcastFields(ig, target, replyFields, token),
    recipient_users:
      typeof target === "string"
        ? "[]"
        : JSON.stringify(target.recipientPeers),
    view_mode: "permanent",
    original_media_type: "2",
    send_attribution: "direct_composer",
    camera_session_id: randomUUID(),
    attachment_fbid: mediaId,
    video_result: mediaId,
    composition_id: randomUUID(),
    upload_id: uploadId,
    timezone_offset: "0",
    configure_mode: "2",
    source_type: "3",
    creation_surface: "camera",
    capture_type: "normal",
    audience: "default",
    media_transformation_info: JSON.stringify({
      width: String(width),
      height: String(height),
      x_transform: "0",
      y_transform: "0",
      zoom: "1.0",
      rotation: "0.0",
      background_coverage: "0.0",
    }),
    clips: JSON.stringify([
      { length: durationSec, source_type: "3", camera_position: "back" },
    ]),
    length: String(durationSec),
    ...(replyFields ?? {}),
  };
  return await broadcastMediaRequest(ig, {
    url: "/api/v1/direct_v2/threads/broadcast/raven_attachment/",
    qs: { video: "1" },
    form,
    signed: true,
  });
}

export async function broadcastInstagramVoiceAttachment(
  ig: InstagramClient,
  target: InstagramBroadcastTarget,
  mediaId: string,
  uploadId: string,
  replyFields: Record<string, string> | null,
  mutationToken: string = numericInstagramToken(),
): Promise<unknown> {
  const waveform = Array.from({ length: 70 }, () =>
    Math.round((0.2 + Math.random() * 0.75) * 1_000) / 1_000,
  );
  const form: Record<string, string> = {
    ...commonBroadcastFields(ig, target, replyFields, mutationToken),
    attachment_fbid: mediaId,
    waveform: JSON.stringify(waveform),
    waveform_sampling_frequency_hz: "10",
    upload_id: uploadId,
    send_attribution: "inbox",
  };
  return await broadcastMediaRequest(ig, {
    url: "/api/v1/direct_v2/threads/broadcast/voice_attachment/",
    form,
  });
}
