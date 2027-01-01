// Pure media helpers for clip pal's reply loop.
//
// The assistant vault is encrypted and the agent reads decrypted rows/media
// through the server's authenticated `/internal/agent/*` routes. Everything
// here is pure and testable without a database or filesystem access.

/** Maximum number of images sent to a vision model in one request. */
export const MAX_VISION_IMAGES = 4;

/** Maximum bytes of a single image sent to the model (5 MB). */
export const MAX_VISION_IMAGE_BYTES = 5 * 1024 * 1024;

/** A media id is a server-generated UUID-ish safe path segment. */
export function isValidMediaId(mediaId) {
  return (
    typeof mediaId === "string" &&
    mediaId.length > 0 &&
    mediaId.length <= 128 &&
    /^[A-Za-z0-9_-]+$/.test(mediaId)
  );
}

/**
 * Internal server route for one attachment's decrypted bytes.
 * Returns null for an invalid id.
 */
export function mediaApiPath(mediaId) {
  if (!isValidMediaId(mediaId)) return null;
  return `/internal/agent/clip-pal/media/${mediaId}`;
}

/** Normalize server/media kinds into image | video | audio | file. */
export function normalizeAttachmentKind(messageKind, mediaKind) {
  const raw = String(mediaKind || messageKind || "").trim().toLowerCase();
  if (!raw) return null;
  if (raw === "text" || raw === "poll") return null;
  if (raw === "image" || raw === "photo" || raw === "sticker") return "image";
  if (raw === "video") return "video";
  if (raw === "audio" || raw === "voice" || raw === "ptt") return "audio";
  return "file";
}

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Build attachment descriptors from one joined message row returned by the
 * internal assistant API. Pure: it never touches the filesystem.
 */
export function attachmentsFromRow(row) {
  if (!row || typeof row !== "object") return [];
  const mediaId = row.media_id ?? row.mediaId ?? null;
  const kind = normalizeAttachmentKind(row.kind, row.media_kind ?? row.mediaKind);
  if (!mediaId && !kind) return [];
  return [
    {
      mediaId: typeof mediaId === "string" ? mediaId : null,
      kind: kind || "file",
      mimeType: row.media_mime_type ?? row.mediaMimeType ?? null,
      fileName: row.media_file_name ?? row.mediaFileName ?? null,
      sizeBytes: toNumber(row.media_size_bytes ?? row.mediaSizeBytes),
      width: toNumber(row.media_width ?? row.mediaWidth),
      height: toNumber(row.media_height ?? row.mediaHeight),
      durationMs: toNumber(row.media_duration_ms ?? row.mediaDurationMs),
    },
  ];
}

/** Normalize one SQL row into the message object the agent handles. */
export function parseMessageRow(row) {
  if (!row || typeof row !== "object") return null;
  const attachments = Array.isArray(row.attachments)
    ? row.attachments
    : attachmentsFromRow(row);
  return {
    ...row,
    text: row.text == null ? "" : String(row.text),
    attachments,
  };
}

/** True when a message has at least one attachment descriptor. */
export function hasAttachments(message) {
  return Array.isArray(message?.attachments) && message.attachments.length > 0;
}

/* ------------------------------------------------------------------------- */
/* Image header parsing (pure JS, no image library)                          */
/* ------------------------------------------------------------------------- */

function pngHeader(bytes) {
  if (bytes.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) if (bytes[i] !== sig[i]) return null;
  if (bytes.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height) return null;
  return { format: "png", mime: "image/png", width, height };
}

function jpegHeader(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset];
    offset += 1;
    // Standalone markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (offset + 1 >= bytes.length) return null;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return null;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (length < 7) return null;
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      if (!width || !height) return null;
      return { format: "jpeg", mime: "image/jpeg", width, height };
    }
    offset += length;
  }
  return null;
}

function gifHeader(bytes) {
  if (bytes.length < 10) return null;
  const magic = bytes.toString("ascii", 0, 6);
  if (magic !== "GIF87a" && magic !== "GIF89a") return null;
  const width = bytes.readUInt16LE(6);
  const height = bytes.readUInt16LE(8);
  if (!width || !height) return null;
  return { format: "gif", mime: "image/gif", width, height };
}

function webpHeader(bytes) {
  if (bytes.length < 20) return null;
  if (bytes.toString("ascii", 0, 4) !== "RIFF") return null;
  if (bytes.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    if (bytes.length < 30) return null;
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = bytes.readUInt16LE(26) & 0x3fff;
    const height = bytes.readUInt16LE(28) & 0x3fff;
    if (!width || !height) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }
  if (chunk === "VP8L") {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const bits = bytes.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    if (!width || !height) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }
  if (chunk === "VP8X") {
    if (bytes.length < 30) return null;
    const width = bytes.readUIntLE(24, 3) + 1;
    const height = bytes.readUIntLE(27, 3) + 1;
    if (!width || !height) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }
  return null;
}

/**
 * Parse PNG/JPEG/GIF/WebP dimensions from header bytes.
 * Returns {format, mime, width, height} or null when unknown/truncated.
 */
export function parseImageHeader(buffer) {
  if (!buffer || typeof buffer.length !== "number" || buffer.length < 10) return null;
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  return (
    pngHeader(bytes) ||
    jpegHeader(bytes) ||
    gifHeader(bytes) ||
    webpHeader(bytes) ||
    null
  );
}

/** Dimensions only, or null. */
export function imageDimensions(buffer) {
  const header = parseImageHeader(buffer);
  return header ? { width: header.width, height: header.height } : null;
}

/* ------------------------------------------------------------------------- */
/* Prompt metadata and payload helpers                                       */
/* ------------------------------------------------------------------------- */

export function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Strip control characters/newlines from untrusted file names, bound length. */
export function sanitizeFileName(name) {
  const clean = String(name ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > 120 ? `${clean.slice(0, 119)}…` : clean;
}

/** One-line untrusted metadata descriptor for the prompt. */
export function describeAttachment(attachment) {
  if (!attachment || typeof attachment !== "object") return "";
  const kind = attachment.kind || "file";
  const name = sanitizeFileName(attachment.fileName) || "no filename";
  const parts = [`${kind}: "${name}"`];
  if (attachment.sizeBytes !== null && attachment.sizeBytes !== undefined) {
    const size = formatBytes(attachment.sizeBytes);
    if (size) parts.push(size);
  }
  if (kind === "image" && attachment.width && attachment.height) {
    parts.push(`${attachment.width}x${attachment.height}`);
  }
  if (kind === "audio" && attachment.durationMs > 0) {
    parts.push(`${(attachment.durationMs / 1000).toFixed(1)} s`);
  }
  if (kind === "video" && attachment.durationMs > 0) {
    parts.push(`${(attachment.durationMs / 1000).toFixed(1)} s`);
  }
  if (attachment.status === "missing") parts.push("file unavailable");
  else if (attachment.status === "corrupt") parts.push("unreadable image data");
  else if (attachment.status === "too_large") {
    const limit = attachment.limit ? formatBytes(attachment.limit) : "";
    parts.push(limit ? `too large to view (limit ${limit})` : "too large to view");
  } else if (attachment.status === "skipped") {
    parts.push(`not sent to model (limit ${MAX_VISION_IMAGES} images)`);
  }
  return `[${parts.join(", ")}]`;
}

/** Base64 data URL for an image part. */
export function imageDataUrl(mimeType, base64) {
  return `data:${mimeType || "application/octet-stream"};base64,${base64}`;
}
