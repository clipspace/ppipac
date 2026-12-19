/**
 * What a photo on the system clipboard means for the composer.
 *
 * Android's own text-input paste ("Paste" / the clipboard preview above the
 * keyboard) only works for content types the focused `EditText` advertises. A
 * React Native `TextInput` advertises text only, so the system shows its red
 * "this app does not support pasting images here" toast and never hands the
 * bytes over. The attach menu therefore offers an explicit "Paste photo from
 * clipboard" action: it is the only thing that reads the clipboard, and only
 * when the user taps it.
 *
 * `expo-clipboard` 58 does expose `getImageAsync()` on Android (the Kotlin
 * module decodes the `content://` URI with `ImageDecoder`), so no new native
 * module is needed for the JS path.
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

/**
 * What the Android native reader hands back. The native half (APK 52+) does
 * the URI discovery, ContentResolver read and cache copy, because only native
 * code can inspect every ClipData item and read the transient `content://`
 * grant before it disappears.
 */
export type ClipboardNativeResult =
  | {
      state: "image";
      uri?: string | null;
      name?: string | null;
      mimeType?: string | null;
      size?: number | null;
    }
  | { state: "text"; text?: string | null }
  | { state: "uri"; uri?: string | null }
  | { state: "too-large"; size?: number | null }
  | { state: "none" }
  | { state: "denied" }
  | { state: "error" };

export type ClipboardNativeAsset =
  | { kind: "asset"; asset: UploadAsset }
  | { kind: "refuse"; reason: ClipboardRefusal; message: string };

/**
 * Native event payload from the composer TextInput's image-paste hooks.
 *
 * It carries the same fields as `pasteImageAsync` (`state`, `uri`, `name`,
 * `mimeType`, `size`, refusal `state`), plus `source` — the URI or clipboard
 * key the native side used for its own duplicate guard — so JS can drop the
 * same paste arriving twice (commitContent + Paste menu) within one window.
 */
export type ClipboardPasteEvent = ClipboardNativeResult & {
  source?: string | null;
  /** SHA-256 of the copied image bytes; dedupes the same tap across URIs. */
  fingerprint?: string | null;
};

/** How recently the same source counts as a duplicate paste, in milliseconds. */
export const IMAGE_PASTE_DEDUPE_MS = 1500;

export interface ImagePasteStamp {
  key: string;
  at: number;
}

/** Stable key for one explicit image-paste event. */
export function imagePasteKey(event: ClipboardPasteEvent): string {
  const fingerprint =
    typeof event.fingerprint === "string" ? event.fingerprint.trim() : "";
  if (fingerprint) return `sha256:${fingerprint}`;
  const source = typeof event.source === "string" ? event.source.trim() : "";
  if (source) return source;
  if (event.state === "image") {
    const uri = typeof event.uri === "string" ? event.uri.trim() : "";
    if (uri) return uri;
  }
  if (event.state === "text") {
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (text) return text;
  }
  return event.state;
}

/**
 * Decide whether an incoming native image-paste event should be handled.
 *
 * Pure: only image paste outcomes (`image`, `too-large`, `denied`, `error`)
 * are accepted; text/URI/empty states are ignored so ordinary text paste keeps
 * its normal behavior. The same source within `windowMs` is treated as the
 * duplicate callback Gboard/system menus can emit for one tap.
 */
export function acceptImagePasteEvent(
  event: ClipboardPasteEvent | null | undefined,
  previous: ImagePasteStamp | null,
  now: number,
  windowMs: number = IMAGE_PASTE_DEDUPE_MS,
): { accept: boolean; stamp: ImagePasteStamp | null } {
  if (!event || typeof event !== "object") return { accept: false, stamp: previous };
  const state = (event as { state?: unknown }).state;
  if (
    state !== "image" &&
    state !== "too-large" &&
    state !== "denied" &&
    state !== "error"
  ) {
    return { accept: false, stamp: previous };
  }
  const key = imagePasteKey(event);
  if (
    previous &&
    previous.key === key &&
    now >= previous.at &&
    now - previous.at < windowMs
  ) {
    return { accept: false, stamp: previous };
  }
  return { accept: true, stamp: { key, at: now } };
}

/**
 * Native image-paste event → asset/refusal, or null when the event is not an
 * image paste outcome and should not touch the composer.
 */
export function clipboardPasteEventResult(
  event: ClipboardPasteEvent | null | undefined,
  options: { maxBytes?: number } = {},
): ClipboardNativeAsset | null {
  if (!event || typeof event !== "object") return null;
  const state = (event as { state?: unknown }).state;
  if (
    state !== "image" &&
    state !== "too-large" &&
    state !== "denied" &&
    state !== "error"
  ) {
    return null;
  }
  return clipboardNativeResult(event, options);
}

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

/** File extension for a clipboard image MIME; JPEG when the type is unknown. */
export function clipboardExtensionForMime(mimeType: string | null | undefined): string {
  const mime = (mimeType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "image/heic" || mime === "image/heif") return "heic";
  if (mime === "image/avif") return "avif";
  if (mime === "image/bmp") return "bmp";
  return "jpeg";
}

function extensionFor(mimeType: string): string {
  return clipboardExtensionForMime(mimeType);
}

/**
 * The URI hiding in clipboard text, or null.
 *
 * Android file managers put the copied file on the clipboard as `text/uri-list`
 * with no `image/*` MIME type at all, so `getImageAsync()` never sees it.
 * Surfacing the URI (rather than reporting an empty clipboard) is what lets
 * the UI say "that is a file link" instead of silently doing nothing.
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
    if (payload.text.trim().length === 0) {
      return {
        kind: "refuse",
        reason: "empty",
        message: "The clipboard has no image.",
      };
    }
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
 * Native clipboard result → an `UploadAsset` pointing at the cache copy, or a
 * refusal with its line. Pure, so the payload-kind and MIME decisions are
 * pinned by the unit tests without an Android device.
 */
export function clipboardNativeResult(
  result: ClipboardNativeResult,
  options: { maxBytes?: number } = {},
): ClipboardNativeAsset {
  const maxBytes = options.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;

  if (result.state === "image") {
    const uri = (result.uri ?? "").trim();
    if (!URI_LIKE.test(uri)) {
      return {
        kind: "refuse",
        reason: "unreadable",
        message:
          "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
      };
    }
    const size = typeof result.size === "number" && Number.isFinite(result.size) ? result.size : 0;
    if (size > maxBytes) {
      return {
        kind: "refuse",
        reason: "too-large",
        message: `That clipboard image is ${megabytes(size)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
      };
    }
    const declared = (result.mimeType ?? "").toLowerCase();
    const mimeType = /^image\//.test(declared) ? declared : "image/jpeg";
    const name = (result.name ?? "").trim() || `clipboard.${clipboardExtensionForMime(mimeType)}`;
    return {
      kind: "asset",
      asset: {
        uri,
        name,
        type: mimeType,
        ...(size > 0 ? { size } : {}),
      },
    };
  }

  if (result.state === "text") {
    const text = result.text ?? "";
    if (text.trim().length === 0) {
      return { kind: "refuse", reason: "empty", message: "The clipboard has no image." };
    }
    if (clipboardUriFromText(text)) {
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

  if (result.state === "uri") {
    return {
      kind: "refuse",
      reason: "uri",
      message:
        "Android put a file link on the clipboard, not an image ppipac can read. Attach it with File instead.",
    };
  }

  if (result.state === "too-large") {
    const size = typeof result.size === "number" && result.size > 0 ? result.size : maxBytes + 1;
    return {
      kind: "refuse",
      reason: "too-large",
      message: `That clipboard image is ${megabytes(size)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
    };
  }

  if (result.state === "denied") {
    return {
      kind: "refuse",
      reason: "denied",
      message:
        "Android did not let ppipac read the clipboard. Try again, or attach the photo from the gallery.",
    };
  }

  if (result.state === "error") {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  return { kind: "refuse", reason: "empty", message: "The clipboard has no image." };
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
 * Device half: one deliberate read and one cache write. Loaded lazily, so the
 * pure half above can be imported by a test runner that has no React Native.
 * ------------------------------------------------------------------------- */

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
 *
 * On Android 10+ APK 52+ the local native module reads every ClipData shape
 * (image URI, text/uri-list, intent URI) and copies the bytes into the cache
 * while the clipboard's transient read grant is alive. Older APKs and iOS keep
 * the `expo-clipboard` path below; the JS ships independently over OTA, so it
 * must never assume the native module exists.
 */
export async function pasteClipboardPhoto(): Promise<
  { kind: "asset"; asset: UploadAsset } | { kind: "refuse"; message: string }
> {
  let payload: ClipboardPayload;
  const { Platform } = await import("react-native");

  if (Platform.OS === "android") {
    let native: { pasteImageAsync?: () => Promise<unknown> } | null = null;
    try {
      const { requireOptionalNativeModule } = await import("expo");
      native = requireOptionalNativeModule("ClipboardPaste") as {
        pasteImageAsync?: () => Promise<unknown>;
      } | null;
    } catch {
      native = null;
    }
    if (native && typeof native.pasteImageAsync === "function") {
      try {
        const raw = await native.pasteImageAsync();
        const decision = clipboardNativeResult((raw ?? { state: "error" }) as ClipboardNativeResult);
        return decision.kind === "asset"
          ? { kind: "asset", asset: decision.asset }
          : { kind: "refuse", message: decision.message };
      } catch (cause) {
        return {
          kind: "refuse",
          message: isPermissionFailure(cause)
            ? "Android did not let ppipac read the clipboard. Try again, or attach the photo from the gallery."
            : "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
        };
      }
    }
  }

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
    const ext = paste.fileName.split(".").pop() ?? "jpeg";
    const name = `clipboard-${Date.now()}.${ext}`;
    const uri = `${directory}${name}`;
    // `EncodingType.Base64` is the string "base64"; naming it avoids importing
    // the enum into the pure half.
    await FileSystem.writeAsStringAsync(uri, paste.base64, { encoding: "base64" });
    await pruneClipboardCache(FileSystem, directory, name);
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

/** Keep at most four `clipboard-*` cache files; best effort, never fatal. */
async function pruneClipboardCache(
  FileSystem: {
    readDirectoryAsync: (uri: string) => Promise<string[]>;
    getInfoAsync: (uri: string) => Promise<{ exists: boolean; modificationTime?: number }>;
    deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  },
  directory: string,
  keepName: string,
): Promise<void> {
  try {
    const names = await FileSystem.readDirectoryAsync(directory);
    const others = names.filter((name) => /^clipboard-/.test(name) && name !== keepName);
    const entries = await Promise.all(
      others.map(async (name) => {
        const info = await FileSystem.getInfoAsync(`${directory}${name}`);
        return {
          name,
          time: info.exists && typeof info.modificationTime === "number" ? info.modificationTime : 0,
        };
      }),
    );
    entries.sort((a, b) => b.time - a.time);
    for (const entry of entries.slice(3)) {
      await FileSystem.deleteAsync(`${directory}${entry.name}`, { idempotent: true });
    }
  } catch {
    // Cache pruning is housekeeping; a failed listing must not fail the paste.
  }
}

/**
 * Subscribe to image pastes the Android TextInput captured on an explicit user
 * paste (Gboard clipboard image tap through commitContent, or the system Paste
 * menu). The native side emits only after that action and copies the bytes
 * into `cache/clipboard-paste/`; this function never reads the clipboard.
 *
 * Loaded lazily and optional: iOS/web and older APKs do not have the event or
 * the module, so the result is null and the attach-sheet tile still works.
 */
export async function subscribeClipboardImagePaste(
  listener: (event: ClipboardPasteEvent) => void,
): Promise<{ remove: () => void } | null> {
  const { Platform } = await import("react-native");
  if (Platform.OS !== "android") return null;
  try {
    const { requireOptionalNativeModule } = await import("expo");
    const native = requireOptionalNativeModule("ClipboardPaste") as {
      addListener?: (
        event: string,
        callback: (payload: ClipboardPasteEvent) => void,
      ) => { remove?: () => void } | undefined;
    } | null;
    if (!native || typeof native.addListener !== "function") return null;
    const subscription = native.addListener("onImagePaste", (payload) => {
      if (payload && typeof payload === "object") listener(payload);
    });
    return {
      remove: () => {
        subscription?.remove?.();
      },
    };
  } catch {
    return null;
  }
}
