/**
 * What a photo on the system clipboard means for the composer.
 *
 * Android's own text-input paste ("Paste" / the clipboard preview above the
 * keyboard) only works for content types the focused `EditText` advertises. A
 * React Native `TextInput` advertises text only, so the system shows its red
 * "this app does not support pasting images here" toast and never hands the
 * bytes over. That toast is Android's, drawn before any JS runs — no JS can
 * dismiss it. What JS *can* do is read the clipboard itself and offer the photo
 * in the composer's own attachment strip.
 *
 * `expo-clipboard` 58 does expose `hasImageAsync()` and `getImageAsync()` on
 * Android (the Kotlin module reads `ClipDescription.hasMimeType("image/*")` and
 * decodes the `content://` URI with `ImageDecoder`), so no new native module is
 * needed for the JS path.
 *
 * This module is deliberately split:
 *  - the top half is pure (payload in, decision out) and is what the tests pin;
 *  - the bottom half does the native reads and the cache file write, and loads
 *    its native modules lazily so importing the pure half never drags a device
 *    module into a test run.
 */

import type { UploadAsset } from "./types";

/**
 * Ceiling for one pasted photo, in bytes of the decoded image.
 *
 * The server accepts 50 MiB, so this is not a server limit — it is the JS
 * heap. `getImageAsync()` hands back the whole image as one base64 string
 * (about 1.33× the byte count on top of the native bitmap), so a pathological
 * paste would sit in memory as tens of megabytes before the upload even
 * starts. 16 MiB covers any phone photo or screenshot re-encoded as JPEG and
 * refuses the freak case with a line instead of an OOM. The clipboard image is
 * requested as JPEG for the same reason: a PNG re-encode of a 12 MP camera
 * photo is routinely larger than the original file.
 */
export const MAX_CLIPBOARD_IMAGE_BYTES = 16 * 1024 * 1024;

/** Requested from `getImageAsync`; JPEG keeps the base64 string small. */
const CLIPBOARD_FORMAT = "jpeg";
const CLIPBOARD_JPEG_QUALITY = 0.92;

/**
 * One raw observation of the clipboard, in the module's own vocabulary.
 *
 * `image`  — `getImageAsync()` returned data (a `data:` URI, or bare base64).
 * `text`   — no image, but there is text; a `content://` link is common after
 *            copying a file in a file manager, and it cannot be decoded here.
 * `none`   — an empty clipboard, or only something this app ignores.
 * `denied` — the platform refused the read (`SecurityException` on Android).
 * `error`  — the read threw for any other reason (codec, provider, no module).
 */
export type ClipboardPayload =
  | { state: "image"; data: string }
  | { state: "text"; text: string }
  | { state: "none" }
  | { state: "denied" }
  | { state: "error" };

/** Why a paste did not stage anything. Every one of these has a line. */
export type ClipboardRefusal = "empty" | "uri" | "too-large" | "denied" | "unreadable";

/** The image, ready to become an `UploadAsset` once it is on disk. */
export interface ClipboardImage {
  /** Whitespace stripped, no `data:` prefix. */
  base64: string;
  mimeType: string;
  fileName: string;
  /** Decoded size, used for the cap and for the staged chip. */
  byteLength: number;
}

export type ClipboardPaste =
  | ({ kind: "stage" } & ClipboardImage)
  | { kind: "refuse"; reason: ClipboardRefusal; message: string };

/** The cheap probe: only ever a MIME check, no bytes are read. */
export type ClipboardProbe =
  | { state: "image" }
  | { state: "uri"; uri: string }
  | { state: "none" };

/**
 * What the composer should do with a probe.
 *
 * `paste`   — show the chip and the sheet row; both stage the photo.
 * `explain` — no decodable image, but a `content://`-ish link: the sheet row is
 *             still tappable so the tap can say why, instead of leaving a dead
 *             grey label with no explanation anywhere.
 * `none`    — nothing to offer; no chip, no enabled row.
 */
export type ClipboardOffer = "paste" | "explain" | "none";

const DATA_URI = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]*)$/i;
const BASE64_ONLY = /^[A-Za-z0-9+/]+={0,2}$/;
const URI_LIKE = /^(content|file|blob):\/\//i;

/** `Base64.DEFAULT` on Android appends a newline; never trust the layout. */
function stripWhitespace(value: string): string {
  return value.replace(/\s+/g, "");
}

/** Decoded byte count of a base64 string, padding accounted for. */
export function base64Bytes(base64: string): number {
  const clean = stripWhitespace(base64);
  if (clean.length === 0) return 0;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Bare base64 carries no type; the module's own magic prefixes decide it. */
function sniffMime(base64: string): string {
  if (base64.startsWith("iVBORw0K")) return "image/png";
  if (base64.startsWith("/9j/")) return "image/jpeg";
  return "image/jpeg";
}

function extensionFor(mimeType: string): string {
  return mimeType === "image/png" ? "png" : "jpeg";
}

/**
 * The URI hiding in clipboard text, or null.
 *
 * Android file managers put the copied file on the clipboard as `text/uri-list`
 * with no `image/*` MIME type at all, so `hasImageAsync()` is false and
 * `getImageAsync()` never sees it. Surfacing the URI (rather than reporting an
 * empty clipboard) is what lets the UI say "that is a file link" instead of
 * silently doing nothing.
 */
export function clipboardUriFromText(text: string): string | null {
  const first = text.trim().split(/\s+/)[0] ?? "";
  return URI_LIKE.test(first) ? first : null;
}

/** Keep either half of a `data:` URI before deciding anything else. */
function parseImageData(data: string): { base64: string; mimeType: string } | null {
  const trimmed = data.trim();
  const match = DATA_URI.exec(trimmed);
  if (match) {
    const base64 = stripWhitespace(match[2] ?? "");
    // An empty payload is an empty clipboard, not an unreadable image; callers
    // get the same "no image" line either way.
    if (base64.length > 0 && !BASE64_ONLY.test(base64)) return null;
    return { base64, mimeType: (match[1] ?? "image/jpeg").toLowerCase() };
  }
  const bare = stripWhitespace(trimmed);
  if (!BASE64_ONLY.test(bare)) return null;
  return { base64: bare, mimeType: sniffMime(bare) };
}

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/**
 * Clipboard payload → a staged image or a refusal with its line.
 *
 * Pure: no device, no clock, no network. The composer only ever reports what
 * this returns, so every branch is one short sentence in one place.
 */
export function clipboardPaste(
  payload: ClipboardPayload,
  options: { maxBytes?: number } = {},
): ClipboardPaste {
  const maxBytes = options.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;

  if (payload.state === "none") {
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image.",
    };
  }

  if (payload.state === "text") {
    const uri = clipboardUriFromText(payload.text);
    if (uri) {
      return {
        kind: "refuse",
        reason: "uri",
        message:
          "Android put a file link on the clipboard, not an image ppipac can read. Attach it with File instead.",
      };
    }
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image — only text.",
    };
  }

  if (payload.state === "denied") {
    return {
      kind: "refuse",
      reason: "denied",
      message:
        "Android did not let ppipac read the clipboard. Try again, or attach the photo from the gallery.",
    };
  }

  if (payload.state === "error") {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  const parsed = parseImageData(payload.data);
  if (!parsed) {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  const byteLength = base64Bytes(parsed.base64);
  if (byteLength === 0) {
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image.",
    };
  }
  if (byteLength > maxBytes) {
    return {
      kind: "refuse",
      reason: "too-large",
      message: `That clipboard image is ${megabytes(byteLength)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
    };
  }

  const ext = extensionFor(parsed.mimeType);
  return {
    kind: "stage",
    base64: parsed.base64,
    mimeType: parsed.mimeType,
    fileName: `clipboard.${ext}`,
    byteLength,
  };
}

/**
 * The chip / sheet-row predicate.
 *
 * The chip only ever appears for a real `image/*` clipboard. The sheet row is
 * also enabled for a `content://`-looking clipboard so the tap can explain it —
 * an enabled row that answers is better than a dead one.
 */
export function clipboardOffer(
  probe: ClipboardProbe,
  options: { room: number; editing?: boolean; busy?: boolean },
): ClipboardOffer {
  if (options.editing || options.busy || options.room <= 0) return "none";
  if (probe.state === "image") return "paste";
  if (probe.state === "uri") return "explain";
  return "none";
}

/* ------------------------------------------------------------------------- *
 * Device half: two reads and one cache write. Loaded lazily, so the pure half
 * above can be imported by a test runner that has no React Native.
 * ------------------------------------------------------------------------- */

/**
 * Whether the clipboard currently holds something worth offering.
 *
 * Reads no image bytes: `hasImageAsync()` is a MIME check on the clip
 * description. Text is read only when there is no image, to spot the Android
 * `content://` case. On web the read would prompt for clipboard permission on
 * every focus, so web stays silent — pasting a screenshot into the web build
 * is the browser's own Ctrl+V, not this path.
 */
export async function probeClipboard(): Promise<ClipboardProbe> {
  try {
    const { Platform } = await import("react-native");
    // Web would prompt for clipboard permission on every focus; pasting a
    // screenshot into the web build is the browser's own Ctrl+V, not this path.
    if (Platform.OS === "web") return { state: "none" };

    const Clipboard = await import("expo-clipboard");
    if (await Clipboard.hasImageAsync()) return { state: "image" };

    // Reading clipboard *text* is only useful for Android's `content://` case.
    // On iOS 16+ `getStringAsync()` raises the system "Allow paste?" banner, so
    // it must never run just to discover that there is nothing there.
    if (Platform.OS !== "android") return { state: "none" };

    const uri = clipboardUriFromText(await Clipboard.getStringAsync());
    return uri ? { state: "uri", uri } : { state: "none" };
  } catch {
    // No native module in this build, or the platform refused the read: no
    // chip. The attach sheet row stays disabled, which is the same silence
    // Android itself gives.
    return { state: "none" };
  }
}

/** Android throws `NoPermissionException` on a `SecurityException`; iOS nulls. */
function isPermissionFailure(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : "";
  return /permission|security/i.test(text);
}

/**
 * Read the clipboard image, write it to the cache, and hand back exactly the
 * `UploadAsset` the gallery picker would have produced. The caller feeds it to
 * the existing upload loop, so preview, progress, cancel and send are the same
 * code path — there is no second upload route.
 */
export async function pasteClipboardPhoto(): Promise<
  { kind: "asset"; asset: UploadAsset } | { kind: "refuse"; message: string }
> {
  let payload: ClipboardPayload;

  try {
    const Clipboard = await import("expo-clipboard");
    const image = await Clipboard.getImageAsync({
      format: CLIPBOARD_FORMAT,
      jpegQuality: CLIPBOARD_JPEG_QUALITY,
    });

    if (image?.data) {
      payload = { state: "image", data: image.data };
    } else {
      // No image: read the text only on Android, where a file manager leaves a
      // `content://` link and the line can say so. On iOS the same read would
      // raise the system paste banner for nothing.
      const { Platform } = await import("react-native");
      payload =
        Platform.OS === "android"
          ? { state: "text", text: await Clipboard.getStringAsync() }
          : { state: "none" };
    }
  } catch (cause) {
    payload = isPermissionFailure(cause) ? { state: "denied" } : { state: "error" };
  }

  const paste = clipboardPaste(payload);
  if (paste.kind !== "stage") {
    return { kind: "refuse", message: paste.message };
  }

  try {
    const FileSystem = await import("expo-file-system/legacy");
    const directory = FileSystem.cacheDirectory;
    if (!directory) throw new Error("This device has no cache directory.");
    const ext = paste.fileName.split(".").pop() ?? "jpg";
    const uri = `${directory}clipboard-${Date.now()}.${ext}`;
    // `EncodingType.Base64` is the string "base64"; naming it avoids importing
    // the enum into the pure half.
    await FileSystem.writeAsStringAsync(uri, paste.base64, { encoding: "base64" });
    return {
      kind: "asset",
      asset: {
        uri,
        name: paste.fileName,
        type: paste.mimeType,
        size: paste.byteLength,
      },
    };
  } catch {
    return {
      kind: "refuse",
      message: "The clipboard image could not be saved for upload. Try again.",
    };
  }
}
