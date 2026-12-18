import { describe, expect, it } from "vitest";

import {
  MAX_CLIPBOARD_IMAGE_BYTES,
  base64Bytes,
  clipboardExtensionForMime,
  clipboardNativeResult,
  clipboardOffer,
  clipboardPaste,
  clipboardUriFromText,
  type ClipboardPayload,
} from "./clipboard-image";

/** A real 1×1 PNG, base64 — small enough to eyeball, valid enough to sniff. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function payload(value: ClipboardPayload) {
  return clipboardPaste(value);
}

describe("base64Bytes", () => {
  it("counts decoded bytes, not characters", () => {
    expect(base64Bytes("iVBORw0K")).toBe(6);
    expect(base64Bytes("AAAA")).toBe(3);
  });

  it("drops padding and the newlines Android's Base64.DEFAULT adds", () => {
    expect(base64Bytes("iVBO\nRw0K\n")).toBe(6);
    expect(base64Bytes("AA==")).toBe(1);
    expect(base64Bytes("AAA=")).toBe(2);
    expect(base64Bytes("")).toBe(0);
  });
});

describe("clipboardUriFromText", () => {
  it("spots a content:// link a file manager copied", () => {
    expect(clipboardUriFromText("content://com.android.providers.media.documents/document/image%3A42")).toBe(
      "content://com.android.providers.media.documents/document/image%3A42",
    );
  });

  it("takes the first entry of a uri-list and ignores plain text", () => {
    expect(clipboardUriFromText("file:///sdcard/DCIM/a.jpg\nfile:///sdcard/DCIM/b.jpg")).toBe(
      "file:///sdcard/DCIM/a.jpg",
    );
    expect(clipboardUriFromText("hello there")).toBeNull();
    expect(clipboardUriFromText("")).toBeNull();
  });
});

describe("clipboardPaste", () => {
  it("stages a data URI exactly as expo-clipboard hands it over", () => {
    const paste = payload({ state: "image", data: `data:image/png;base64,${PNG_BASE64}` });

    expect(paste.kind).toBe("stage");
    if (paste.kind !== "stage") return;
    expect(paste.mimeType).toBe("image/png");
    expect(paste.fileName).toBe("clipboard.png");
    expect(paste.base64).toBe(PNG_BASE64);
    expect(paste.byteLength).toBe(base64Bytes(PNG_BASE64));
  });

  it("stages a jpeg data URI and keeps the newlines out of the payload", () => {
    const wrapped = "/9j/4AAQ\nSkZJRg==\n";
    const paste = payload({ state: "image", data: `data:image/jpeg;base64,${wrapped}` });

    expect(paste.kind).toBe("stage");
    if (paste.kind !== "stage") return;
    expect(paste.mimeType).toBe("image/jpeg");
    expect(paste.fileName).toBe("clipboard.jpeg");
    expect(paste.base64).toBe("/9j/4AAQSkZJRg==");
    expect(paste.base64).not.toContain("\n");
  });

  it("sniffs a bare base64 payload instead of guessing jpeg every time", () => {
    const paste = payload({ state: "image", data: PNG_BASE64 });

    expect(paste.kind).toBe("stage");
    if (paste.kind !== "stage") return;
    expect(paste.mimeType).toBe("image/png");
  });

  it("refuses an image over the cap and names both numbers", () => {
    const big = payload(
      // 23M base64 chars ≈ 17 MB decoded: past the 16 MiB default cap.
      { state: "image", data: `data:image/jpeg;base64,${"/9j/".padEnd(23_000_000, "A")}` },
    );

    expect(big.kind).toBe("refuse");
    if (big.kind !== "refuse") return;
    expect(big.reason).toBe("too-large");
    expect(big.message).toContain("MB");
    expect(big.message).toContain("Photo");
  });

  it("honours a caller's smaller cap", () => {
    const paste = clipboardPaste(
      { state: "image", data: `data:image/png;base64,${PNG_BASE64}` },
      { maxBytes: 8 },
    );

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("too-large");
  });

  it("keeps the default cap at 16 MiB, under the server's 50 MiB", () => {
    expect(MAX_CLIPBOARD_IMAGE_BYTES).toBe(16 * 1024 * 1024);
  });

  it("says the clipboard is empty when there is nothing on it", () => {
    const paste = payload({ state: "none" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("empty");
    expect(paste.message).toBe("The clipboard has no image.");
  });

  it("says the clipboard has no image when it holds only text", () => {
    const paste = payload({ state: "text", text: "just some words" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("empty");
    expect(paste.message).toBe("The clipboard has no image — only text.");
  });

  it("does not call an empty clipboard 'only text'", () => {
    const paste = payload({ state: "text", text: "   " });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("empty");
    expect(paste.message).toBe("The clipboard has no image.");
  });

  it("turns an Android content:// clipboard into a line, not a dead button", () => {
    const paste = payload({
      state: "text",
      text: "content://com.android.providers.downloads.documents/document/24",
    });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("uri");
    expect(paste.message).toContain("file link");
    expect(paste.message).toContain("File");
  });

  it("treats a file:// link the same way", () => {
    const paste = payload({ state: "text", text: "file:///sdcard/DCIM/Camera/IMG_0001.jpg" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("uri");
  });

  it("reports a denied read as denied, not as an empty clipboard", () => {
    const paste = payload({ state: "denied" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("denied");
    expect(paste.message).toContain("did not let ppipac read");
  });

  it("reports an unreadable clipboard image with a way forward", () => {
    const paste = payload({ state: "error" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("unreadable");
    expect(paste.message).toContain("gallery");
  });

  it("refuses garbage data instead of writing a corrupt file", () => {
    const paste = payload({ state: "image", data: "not base64 at all!" });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("unreadable");
  });

  it("treats an empty payload as an empty clipboard", () => {
    const paste = payload({ state: "image", data: "data:image/png;base64," });

    expect(paste.kind).toBe("refuse");
    if (paste.kind !== "refuse") return;
    expect(paste.reason).toBe("empty");
  });
});

describe("clipboardExtensionForMime", () => {
  it("maps image MIME types to their file extensions", () => {
    expect(clipboardExtensionForMime("image/png")).toBe("png");
    expect(clipboardExtensionForMime("image/jpeg")).toBe("jpeg");
    expect(clipboardExtensionForMime("image/webp")).toBe("webp");
    expect(clipboardExtensionForMime("image/heic")).toBe("heic");
    expect(clipboardExtensionForMime("IMAGE/PNG")).toBe("png");
  });

  it("falls back to jpeg when the provider gives no useful type", () => {
    expect(clipboardExtensionForMime(null)).toBe("jpeg");
    expect(clipboardExtensionForMime("application/octet-stream")).toBe("jpeg");
  });
});

describe("clipboardNativeResult", () => {
  it("accepts a content:// image URI copied straight off the clipboard", () => {
    const result = clipboardNativeResult({
      state: "image",
      uri: "content://media/external/images/media/42",
      mimeType: "image/png",
      size: 2048,
      name: "clipboard.png",
    });

    expect(result.kind).toBe("asset");
    if (result.kind !== "asset") return;
    expect(result.asset).toEqual({
      uri: "content://media/external/images/media/42",
      name: "clipboard.png",
      type: "image/png",
      size: 2048,
    });
  });

  it("accepts the cache file URI the native reader copies to", () => {
    const result = clipboardNativeResult({
      state: "image",
      uri: "file:///data/user/0/dev.ppipac.mobile/cache/clipboard-paste/clipboard-1.webp",
      mimeType: "image/webp",
      size: 4096,
    });

    expect(result.kind).toBe("asset");
    if (result.kind !== "asset") return;
    expect(result.asset.name).toBe("clipboard.webp");
    expect(result.asset.type).toBe("image/webp");
  });

  it("rejects a text-only clipboard with the honest message", () => {
    const result = clipboardNativeResult({ state: "text", text: "just some words" });

    expect(result.kind).toBe("refuse");
    if (result.kind !== "refuse") return;
    expect(result.reason).toBe("empty");
    expect(result.message).toBe("The clipboard has no image — only text.");
  });

  it("calls a blank clipboard empty rather than 'only text'", () => {
    const result = clipboardNativeResult({ state: "text", text: "" });

    expect(result.kind).toBe("refuse");
    if (result.kind !== "refuse") return;
    expect(result.message).toBe("The clipboard has no image.");
  });

  it("rejects a copyless image result with no URI", () => {
    const result = clipboardNativeResult({ state: "image", uri: "", mimeType: "image/jpeg" });

    expect(result.kind).toBe("refuse");
    if (result.kind !== "refuse") return;
    expect(result.reason).toBe("unreadable");
  });

  it("refuses an oversized native copy", () => {
    const result = clipboardNativeResult({ state: "too-large", size: 20 * 1024 * 1024 });

    expect(result.kind).toBe("refuse");
    if (result.kind !== "refuse") return;
    expect(result.reason).toBe("too-large");
    expect(result.message).toContain("20 MB");
    expect(result.message).toContain("16 MB");
  });

  it("reports denied and non-image URI results with their own lines", () => {
    const denied = clipboardNativeResult({ state: "denied" });
    const uri = clipboardNativeResult({ state: "uri", uri: "content://docs/1" });

    expect(denied.kind === "refuse" && denied.reason).toBe("denied");
    expect(uri.kind === "refuse" && uri.reason).toBe("uri");
    expect(uri.kind === "refuse" && uri.message).toContain("file link");
  });
});

describe("clipboardOffer", () => {
  const room = { room: 4 };

  it("offers the chip for a real image", () => {
    expect(clipboardOffer({ state: "image" }, room)).toBe("paste");
  });

  it("offers only an explanation for a content:// clipboard", () => {
    expect(clipboardOffer({ state: "uri", uri: "content://x/1" }, room)).toBe("explain");
  });

  it("offers nothing for an empty clipboard", () => {
    expect(clipboardOffer({ state: "none" }, room)).toBe("none");
  });

  it("stays out of the way while editing, uploading or already at ten photos", () => {
    expect(clipboardOffer({ state: "image" }, { ...room, editing: true })).toBe("none");
    expect(clipboardOffer({ state: "image" }, { ...room, busy: true })).toBe("none");
    expect(clipboardOffer({ state: "image" }, { room: 0 })).toBe("none");
    expect(clipboardOffer({ state: "uri", uri: "content://x/1" }, { room: 0 })).toBe("none");
  });
});
