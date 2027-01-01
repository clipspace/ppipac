// Tests for scripts/lib/clip-pal-media.mjs: media SQL/row parsing, stored-file
// path safety, image header dimensions and prompt metadata descriptors.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_VISION_IMAGES,
  attachmentsFromRow,
  describeAttachment,
  formatBytes,
  imageDataUrl,
  imageDimensions,
  isValidMediaId,
  mediaApiPath,
  normalizeAttachmentKind,
  parseImageHeader,
  parseMessageRow,
  sanitizeFileName,
} from "./lib/clip-pal-media.mjs";
/* ------------------------------------------------------------------------- */
/* Paths and kinds                                                           */
/* ------------------------------------------------------------------------- */

test("mediaApiPath: maps media ids to the internal route and rejects bad ids", () => {
  assert.equal(
    mediaApiPath("1234-abcd_ef"),
    "/internal/agent/clip-pal/media/1234-abcd_ef",
  );
  for (const bad of ["", "../x", "a/b", "a\\b", null, undefined, "x".repeat(129)]) {
    assert.equal(mediaApiPath(bad), null);
    assert.equal(isValidMediaId(bad), false);
  }
  assert.equal(isValidMediaId("1234-abcd_ef"), true);
});

test("normalizeAttachmentKind: maps server message/media kinds to image/video/audio/file", () => {
  assert.equal(normalizeAttachmentKind("image", "image"), "image");
  assert.equal(normalizeAttachmentKind("sticker", "sticker"), "image");
  assert.equal(normalizeAttachmentKind("video", "video"), "video");
  assert.equal(normalizeAttachmentKind("audio", "audio"), "audio");
  assert.equal(normalizeAttachmentKind("document", "document"), "file");
  assert.equal(normalizeAttachmentKind("text", "image"), "image");
  assert.equal(normalizeAttachmentKind("text", null), null);
});

/* ------------------------------------------------------------------------- */
/* Row parsing                                                               */
/* ------------------------------------------------------------------------- */

test("attachmentsFromRow + parseMessageRow: caption optional, media fields kept", () => {
  const imageRow = {
    id: "m1",
    text: null,
    kind: "image",
    media_id: "media-1",
    media_kind: "image",
    media_mime_type: "image/jpeg",
    media_file_name: "fotka.jpg",
    media_size_bytes: 12345,
    media_width: 800,
    media_height: 600,
    media_duration_ms: null,
  };
  const parsed = parseMessageRow(imageRow);
  assert.equal(parsed.text, "");
  assert.equal(parsed.attachments.length, 1);
  assert.deepEqual(parsed.attachments[0], {
    mediaId: "media-1",
    kind: "image",
    mimeType: "image/jpeg",
    fileName: "fotka.jpg",
    sizeBytes: 12345,
    width: 800,
    height: 600,
    durationMs: null,
  });

  const textRow = parseMessageRow({ id: "m2", text: "ahoj", kind: "text", media_id: null });
  assert.equal(textRow.text, "ahoj");
  assert.deepEqual(textRow.attachments, []);

  // A broken non-text row with no media_id is still an attachment to answer.
  const broken = parseMessageRow({ id: "m3", text: "", kind: "video", media_id: null });
  assert.equal(broken.attachments.length, 1);
  assert.equal(broken.attachments[0].kind, "video");
  assert.equal(broken.attachments[0].mediaId, null);
  assert.deepEqual(attachmentsFromRow(null), []);
});

/* ------------------------------------------------------------------------- */
/* Image headers                                                             */
/* ------------------------------------------------------------------------- */

function png(width, height) {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function jpeg(width, height) {
  const bytes = Buffer.alloc(11);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  bytes.writeUInt16BE(7, 4);
  bytes[6] = 8;
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes;
}

function gif(width, height) {
  const bytes = Buffer.alloc(10);
  bytes.write("GIF89a", 0, "ascii");
  bytes.writeUInt16LE(width, 6);
  bytes.writeUInt16LE(height, 8);
  return bytes;
}

function webpVp8x(width, height) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(22, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  bytes.writeUInt32LE(10, 16);
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}

function webpVp8l(width, height) {
  const bytes = Buffer.alloc(25);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(17, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8L", 12, "ascii");
  bytes.writeUInt32LE(5, 16);
  bytes[20] = 0x2f;
  bytes.writeUInt32LE((width - 1) | ((height - 1) << 14), 21);
  return bytes;
}

test("parseImageHeader: PNG, JPEG, GIF, WebP dimensions", () => {
  assert.deepEqual(parseImageHeader(png(640, 480)), {
    format: "png",
    mime: "image/png",
    width: 640,
    height: 480,
  });
  assert.deepEqual(parseImageHeader(jpeg(1280, 720)), {
    format: "jpeg",
    mime: "image/jpeg",
    width: 1280,
    height: 720,
  });
  assert.deepEqual(parseImageHeader(gif(320, 240)), {
    format: "gif",
    mime: "image/gif",
    width: 320,
    height: 240,
  });
  assert.deepEqual(parseImageHeader(webpVp8x(1000, 500)), {
    format: "webp",
    mime: "image/webp",
    width: 1000,
    height: 500,
  });
  assert.deepEqual(parseImageHeader(webpVp8l(77, 55)), {
    format: "webp",
    mime: "image/webp",
    width: 77,
    height: 55,
  });
  assert.deepEqual(imageDimensions(png(10, 20)), { width: 10, height: 20 });
});

test("parseImageHeader: corrupt/truncated/foreign bytes return null", () => {
  assert.equal(parseImageHeader(null), null);
  assert.equal(parseImageHeader(Buffer.from("not an image at all")), null);
  const truncatedPng = png(100, 100).subarray(0, 20);
  assert.equal(parseImageHeader(truncatedPng), null);
  const badJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x01, 0x00]);
  assert.equal(parseImageHeader(badJpeg), null);
  const zeroPng = png(0, 100);
  assert.equal(parseImageHeader(zeroPng), null);
});

/* ------------------------------------------------------------------------- */
/* Prompt descriptors                                                        */
/* ------------------------------------------------------------------------- */

test("describeAttachment: metadata, honesty statuses and bounded file names", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(sanitizeFileName("evil\nname\r\t.jpg"), "evil name .jpg");
  assert.ok(sanitizeFileName("x".repeat(300)).length <= 120);
  assert.equal(sanitizeFileName(null), "");

  const image = describeAttachment({
    kind: "image",
    fileName: "foto.jpg",
    sizeBytes: 2048,
    width: 800,
    height: 600,
  });
  assert.match(image, /image/);
  assert.match(image, /foto\.jpg/);
  assert.match(image, /2\.0 KB/);
  assert.match(image, /800x600/);

  assert.match(
    describeAttachment({ kind: "image", fileName: "a.png", status: "missing" }),
    /file unavailable/,
  );
  assert.match(
    describeAttachment({ kind: "image", fileName: "a.png", status: "corrupt" }),
    /unreadable image data/,
  );
  assert.match(
    describeAttachment({
      kind: "image",
      fileName: "big.png",
      status: "too_large",
      limit: 5 * 1024 * 1024,
    }),
    /too large to view \(limit 5\.0 MB\)/,
  );
  assert.match(
    describeAttachment({ kind: "image", fileName: "x.png", status: "skipped" }),
    new RegExp(`limit ${MAX_VISION_IMAGES} images`),
  );
  const video = describeAttachment({
    kind: "video",
    fileName: "clip\n.mp4",
    sizeBytes: 1024 * 1024,
    durationMs: 3500,
  });
  assert.match(video, /video/);
  assert.match(video, /3\.5 s/);
  assert.ok(!video.includes("\n"));
  assert.equal(imageDataUrl("image/png", "AAAA"), "data:image/png;base64,AAAA");
});
