// Tests for scripts/lib/clip-pal-media.mjs: media SQL/row parsing, stored-file
// path safety, image header dimensions and prompt metadata descriptors.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  CONTEXT_SQL,
  INCOMING_SQL,
  MAX_VISION_IMAGES,
  attachmentsFromRow,
  describeAttachment,
  formatBytes,
  imageDataUrl,
  imageDimensions,
  isValidMediaId,
  mediaFilePath,
  normalizeAttachmentKind,
  parseImageHeader,
  parseMessageRow,
  sanitizeFileName,
} from "./lib/clip-pal-media.mjs";
import { sqliteQuery } from "./lib/clip-pal-model.mjs";

/* ------------------------------------------------------------------------- */
/* Paths and kinds                                                           */
/* ------------------------------------------------------------------------- */

test("mediaFilePath: joins the vault media dir and rejects traversal ids", () => {
  assert.equal(
    mediaFilePath("/data/users/clippal/messages.db", "1234-abcd_ef"),
    "/data/users/clippal/media/1234-abcd_ef",
  );
  for (const bad of ["", "../x", "a/b", "a\\b", null, undefined, "x".repeat(129)]) {
    assert.equal(mediaFilePath("/data/users/clippal/messages.db", bad), null);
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
/* Real SQLite query shape                                                   */
/* ------------------------------------------------------------------------- */

test("INCOMING_SQL/CONTEXT_SQL: picks text and attachment-only rows, joins media", () => {
  const dir = mkdtempSync(join(tmpdir(), "clip-pal-media-"));
  const db = join(dir, "messages.db");
  const script = `
import sqlite3, sys
db = sys.argv[1]
c = sqlite3.connect(db)
c.executescript("""
CREATE TABLE chats (id TEXT PRIMARY KEY, remote_id TEXT);
CREATE TABLE media (id TEXT PRIMARY KEY, kind TEXT, mime_type TEXT, file_name TEXT,
  size_bytes INTEGER, width INTEGER, height INTEGER, duration_ms INTEGER);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, chat_id TEXT, direction TEXT, kind TEXT, text TEXT,
  media_id TEXT, timestamp INTEGER, sender_name TEXT
);
INSERT INTO chats VALUES ('dm', 'ppipac:dm:a:b'), ('other', 'ppipac:group:x');
INSERT INTO media VALUES ('media-1', 'image', 'image/png', 'shot.png', 2048, 640, 480, NULL);
INSERT INTO messages VALUES
  ('m1', 'dm', 'incoming', 'text', 'ahoj', NULL, 1, 'Jachym'),
  ('m2', 'dm', 'incoming', 'image', NULL, 'media-1', 2, 'Jachym'),
  ('m3', 'dm', 'incoming', 'image', '', 'media-missing', 3, 'Jachym'),
  ('m4', 'dm', 'incoming', 'audio', NULL, NULL, 4, 'Jachym'),
  ('m5', 'dm', 'outgoing', 'image', NULL, 'media-1', 5, 'clippal'),
  ('m6', 'other', 'incoming', 'text', 'skip me', NULL, 6, 'Jachym'),
  ('m7', 'dm', 'incoming', 'text', NULL, NULL, 7, 'Jachym');
""")
c.commit()
`;
  const made = spawnSync("python3", ["-c", script, db], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  try {
    const incoming = sqliteQuery(db, INCOMING_SQL, [0, 10]).map(parseMessageRow);
    assert.deepEqual(
      incoming.map((row) => row.id),
      ["m1", "m2", "m3", "m4"],
    );
    assert.equal(incoming[0].attachments.length, 0);
    const image = incoming[1];
    assert.equal(image.text, "");
    assert.equal(image.attachments[0].mimeType, "image/png");
    assert.equal(image.attachments[0].fileName, "shot.png");
    assert.equal(image.attachments[0].width, 640);
    assert.equal(image.attachments[0].height, 480);
    // Missing media row still arrives with the id so the agent can report it.
    assert.equal(incoming[2].attachments[0].mediaId, "media-missing");
    assert.equal(incoming[2].attachments[0].kind, "image");
    assert.equal(incoming[2].attachments[0].fileName, null);
    assert.equal(incoming[3].attachments[0].kind, "audio");

    const context = sqliteQuery(db, CONTEXT_SQL, ["dm", 20]).map(parseMessageRow);
    assert.deepEqual(
      context.map((row) => row.id).sort(),
      ["m1", "m2", "m3", "m4", "m5"],
    );
    const contextImage = context.find((row) => row.id === "m2");
    assert.equal(contextImage.attachments[0].mediaId, "media-1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
