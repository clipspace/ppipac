/**
 * Pure helpers for the in-app device gallery (`app/(app)/picker.tsx`).
 *
 * Everything that can be reasoned about without a phone lives here so the
 * screen stays a thin renderer and Vitest can cover the tricky parts: turning a
 * MediaLibrary asset into a tile, the ordered selection, the drag → index →
 * label mapping of the right-edge quick-scroll handle, and the permission
 * state machine.
 *
 * The module deliberately imports nothing native. `expo-media-library` stays
 * behind the route layer so the tests (and the web bundle) never load it.
 */

import type { UploadAsset } from "./types";
import { translateCurrent } from "./i18n/locales";

/** Just the fields the grid reads; a `MediaLibrary.Asset` is assignable. */
export interface DeviceAsset {
  id: string;
  uri: string;
  mediaType: string;
  width?: number;
  height?: number;
  /** Seconds for videos, 0 for photos. */
  duration?: number;
  /** Unix milliseconds. */
  creationTime?: number;
  modificationTime?: number;
  filename?: string;
  albumId?: string;
}

export type GalleryKind = "image" | "video";

export interface GalleryItem {
  id: string;
  uri: string;
  kind: GalleryKind;
  /** Seconds; 0 for photos. */
  duration: number;
  /** `1:07` for videos, empty otherwise. */
  durationLabel: string;
  /** Sort key, Unix milliseconds; 0 when the device did not say. */
  creationTime: number;
  filename: string;
  albumId?: string;
}

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v", "3gp", "webm", "mkv", "avi"]);
const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "heic",
  "heif",
  "bmp",
  "avif",
]);

/** `photo`/`video` → a tile; audio and unknowns have no tile. */
export function galleryKindOf(mediaType: string | undefined): GalleryKind | null {
  if (mediaType === "photo" || mediaType === "image") return "image";
  if (mediaType === "video") return "video";
  return null;
}

/**
 * `m:ss`, or `h:mm:ss` past an hour. Rounded to the second, like every player
 * chip: a 7.4 s clip reads `0:07`. Negative or missing values read as empty.
 */
export function formatClipDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "";
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** One asset → one tile, or `null` for media the grid does not show. */
export function toGalleryItem(asset: DeviceAsset): GalleryItem | null {
  const kind = galleryKindOf(asset.mediaType);
  if (!kind) return null;
  if (!asset.id || !asset.uri) return null;
  const duration = kind === "video" ? Math.max(0, asset.duration ?? 0) : 0;
  return {
    id: asset.id,
    uri: asset.uri,
    kind,
    duration,
    durationLabel: kind === "video" ? formatClipDuration(duration) : "",
    creationTime:
      Number.isFinite(asset.creationTime) && (asset.creationTime ?? 0) > 0
        ? (asset.creationTime as number)
        : 0,
    filename: asset.filename ?? "",
    ...(asset.albumId ? { albumId: asset.albumId } : {}),
  };
}

/**
 * Map a library page to grid items: drop audio, drop duplicates (the same
 * asset can appear twice on Android after a copy), newest first.
 *
 * The library already sorts by creation time; sorting again keeps a merged
 * page and a single album consistent even when the device is sloppy, and a
 * stable sort keeps equal timestamps in library order.
 */
export function toGalleryItems(assets: readonly DeviceAsset[]): GalleryItem[] {
  const seen = new Set<string>();
  const items: GalleryItem[] = [];
  for (const asset of assets) {
    if (seen.has(asset.id)) continue;
    const item = toGalleryItem(asset);
    if (!item) continue;
    seen.add(asset.id);
    items.push(item);
  }
  return items.sort((a, b) => b.creationTime - a.creationTime);
}

/** Append a paged fetch without duplicating the overlap between pages. */
export function mergeGalleryPage(
  current: readonly GalleryItem[],
  incoming: readonly GalleryItem[],
): GalleryItem[] {
  if (incoming.length === 0) return current as GalleryItem[];
  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * Hand the existing upload path exactly what `expo-image-picker` gives it:
 * a local `uri`, a filename with an extension, and a MIME type. Nothing
 * downstream reads the media library.
 */
export function galleryItemsToUploadAssets(
  items: readonly GalleryItem[],
): UploadAsset[] {
  return items.map((item) => {
    const extension = extensionOf(item.filename, item.kind);
    const name =
      item.filename && item.filename.includes(".")
        ? item.filename
        : `${item.kind === "video" ? "video" : "photo"}-${item.id.replace(/[^A-Za-z0-9_-]/g, "")}.${extension}`;
    return {
      uri: item.uri,
      name,
      type: mimeForExtension(extension, item.kind),
    };
  });
}

function extensionOf(filename: string, kind: GalleryKind): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(filename ?? "");
  const candidate = match?.[1]?.toLowerCase();
  if (candidate && (VIDEO_EXTENSIONS.has(candidate) || IMAGE_EXTENSIONS.has(candidate))) {
    return candidate;
  }
  return kind === "video" ? "mp4" : "jpg";
}

function mimeForExtension(extension: string, kind: GalleryKind): string {
  switch (extension) {
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "bmp":
      return "image/bmp";
    case "avif":
      return "image/avif";
    case "mov":
      return "video/quicktime";
    case "m4v":
      return "video/x-m4v";
    case "3gp":
      return "video/3gpp";
    case "webm":
      return "video/webm";
    case "mkv":
      return "video/x-matroska";
    case "mp4":
      return "video/mp4";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    default:
      return kind === "video" ? "video/mp4" : "image/jpeg";
  }
}

/* -------------------------------------------------------------------------- */
/* Selection                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Ordered selection: the array itself is the order the photos will be sent in,
 * which is what the numbered badges show.
 */
export type GallerySelection = readonly string[];

export function toggleSelection(
  selection: GallerySelection,
  id: string,
  limit: number,
): GallerySelection {
  if (selection.includes(id)) {
    return selection.filter((entry) => entry !== id);
  }
  if (limit <= 0) return selection;
  if (selection.length >= limit) return selection;
  return [...selection, id];
}

/** 1-based badge number, or 0 when the tile is not selected. */
export function selectionPosition(selection: GallerySelection, id: string): number {
  return selection.indexOf(id) + 1;
}

/** The chosen items in tap order, skipping ids the current page no longer has. */
export function selectedItems(
  selection: GallerySelection,
  items: readonly GalleryItem[],
): GalleryItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const chosen: GalleryItem[] = [];
  for (const id of selection) {
    const item = byId.get(id);
    if (item) chosen.push(item);
  }
  return chosen;
}

/* -------------------------------------------------------------------------- */
/* Pinned confirm action copy                                                  */
/* -------------------------------------------------------------------------- */

function normalizeCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export interface SelectionActionCopy {
  /** Status next to the confirm button at the top of the photo sheet. */
  status: string;
  /** Visible confirm button label. */
  action: string;
  /** Spoken confirm button label, with the singular handled properly. */
  accessibilityLabel: string;
  /** False at zero selected and while an upload is in flight. */
  canCommit: boolean;
  /** Whether a clear-selection action makes sense right now. */
  canClear: boolean;
}

/**
 * Copy and enabled-state for the pinned top action bar in `MediaPicker`.
 *
 * The bar stays rendered at zero selected so picking the first photo does not
 * shift the sheet; it only turns the disabled instruction into the pink
 * "Add photo(s)" action once something is selected.
 */
export function selectionActionCopy({
  count,
  uploading = false,
}: {
  count: number;
  uploading?: boolean;
}): SelectionActionCopy {
  const n = normalizeCount(count);
  const photos = n === 1 ? "photo" : "photos";
  const action = n === 1 ? "Add photo" : n > 1 ? `Add ${n} photos` : "Add";
  if (uploading) {
    return {
      status: "Uploading…",
      action,
      accessibilityLabel: n > 0 ? `Uploading ${n} ${photos}` : "Uploading photos",
      canCommit: false,
      canClear: false,
    };
  }
  if (n === 0) {
    return {
      status: "Pick photos to send",
      action,
      accessibilityLabel: "Add photos to the message",
      canCommit: false,
      canClear: false,
    };
  }
  return {
    status: `${n} selected`,
    action,
    accessibilityLabel: `Add ${n} ${photos} to the message`,
    canCommit: true,
    canClear: true,
  };
}

export interface PickerSendActionCopy {
  /** Clamped selection count shown on the header action. */
  count: number;
  /** False at zero selected, when the header only offers the album chooser. */
  canSend: boolean;
  /** Visible compact label on the top-right pink button. */
  label: string;
  /** Spoken label for the send button. */
  accessibilityLabel: string;
}

/** Copy and enabled-state for the full-screen gallery's top-right send button. */
export function pickerSendActionCopy(count: number): PickerSendActionCopy {
  const n = normalizeCount(count);
  if (n === 0) {
    return {
      count: 0,
      canSend: false,
      label: translateCurrent("picker.send"),
      accessibilityLabel: translateCurrent("picker.sendPhotos"),
    };
  }
  return {
    count: n,
    canSend: true,
    label: translateCurrent("picker.sendCount", { count: n }),
    accessibilityLabel: translateCurrent(
      n === 1 ? "picker.sendItemOne" : "picker.sendItemOther",
      { count: n },
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* Albums                                                                      */
/* -------------------------------------------------------------------------- */

export interface AlbumSummary {
  id: string;
  title: string;
  assetCount: number;
  /** Unix milliseconds of the newest asset we could see, when we looked. */
  lastAssetAt?: number;
}

/**
 * Most recent album first, then alphabetical. Albums whose newest asset is
 * unknown fall to the bottom instead of pretending to be new.
 */
export function sortAlbumsByRecency(albums: readonly AlbumSummary[]): AlbumSummary[] {
  return [...albums].sort((a, b) => {
    const aTime = a.lastAssetAt ?? -1;
    const bTime = b.lastAssetAt ?? -1;
    if (aTime !== bTime) return bTime - aTime;
    return a.title.localeCompare(b.title);
  });
}

/* -------------------------------------------------------------------------- */
/* Quick scroll                                                                */
/* -------------------------------------------------------------------------- */

/** Square tile edge for `columns` columns with `gap` between them. */
export function gridTileSize(width: number, columns = 3, gap = 2): number {
  if (!Number.isFinite(width) || width <= 0 || columns <= 0) return 0;
  return Math.floor((width - gap * (columns - 1)) / columns);
}

/**
 * A pixel position of the grabber inside its track → the item index to jump
 * to. The track is the drag range, not the whole screen, so `offsetY` is
 * already clamped to `[0, trackHeight]` for us.
 */
export function quickScrollIndex(
  offsetY: number,
  trackHeight: number,
  itemCount: number,
): number {
  if (itemCount <= 0) return 0;
  if (!Number.isFinite(offsetY) || !Number.isFinite(trackHeight) || trackHeight <= 0) {
    return 0;
  }
  const clamped = Math.min(Math.max(offsetY, 0), trackHeight);
  const fraction = clamped / trackHeight;
  return Math.min(itemCount - 1, Math.round(fraction * (itemCount - 1)));
}

/** The inverse: where the grabber sits for the item at `index`. */
export function quickScrollGrabberY(
  index: number,
  itemCount: number,
  trackHeight: number,
): number {
  if (itemCount <= 1 || trackHeight <= 0) return 0;
  const clamped = Math.min(Math.max(index, 0), itemCount - 1);
  return (clamped / (itemCount - 1)) * trackHeight;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function startOfDay(value: number): number {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * The bubble beside the grabber: `Today`, `Yesterday`, then `Mar 2026`.
 * A missing timestamp says nothing rather than guessing.
 */
export function quickScrollLabel(
  creationTime: number | null | undefined,
  now: number,
): string {
  if (!creationTime || !Number.isFinite(creationTime)) return "";
  const day = startOfDay(creationTime);
  const today = startOfDay(now);
  if (day === today) return translateCurrent("picker.today");
  // Local date arithmetic, not `- 86_400_000`: a DST change makes the day 23
  // or 25 hours long and would turn a real yesterday into "Oct 2025".
  const previous = new Date(today);
  previous.setDate(previous.getDate() - 1);
  if (day === previous.getTime()) return translateCurrent("picker.yesterday");
  const date = new Date(creationTime);
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * The scroll offset for a flat item index in a `numColumns` grid. Used by the
 * rail to jump without measuring the list (rows are fixed-height squares).
 */
export function indexToScrollOffset(input: {
  index: number;
  columns: number;
  tileSize: number;
  gap: number;
  paddingTop: number;
}): number {
  const { index, columns, tileSize, gap, paddingTop } = input;
  if (index <= 0 || columns <= 0) return 0;
  const row = Math.floor(index / columns);
  return Math.max(0, paddingTop + row * (tileSize + gap));
}

/** The inverse: which tile sits at the top for a scroll offset. */
export function scrollOffsetToIndex(input: {
  offset: number;
  columns: number;
  tileSize: number;
  gap: number;
  paddingTop: number;
}): number {
  const { offset, columns, tileSize, gap, paddingTop } = input;
  const rowHeight = tileSize + gap;
  if (columns <= 0 || rowHeight <= 0) return 0;
  const row = Math.floor((offset - paddingTop) / rowHeight);
  return Math.max(0, Math.round(row) * columns);
}

/* -------------------------------------------------------------------------- */
/* Permissions                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * What the screen should render:
 * - `unsupported` — web; the system picker is used instead.
 * - `granted` — the grid can load.
 * - `request` — ask now; the OS still shows a prompt.
 * - `blocked` — the OS will not prompt again; only Settings can change it.
 */
export type AccessState = "unsupported" | "granted" | "request" | "blocked";

export function resolveAccessState(input: {
  platform: string;
  status: string;
  canAskAgain: boolean;
}): AccessState {
  if (input.platform === "web") return "unsupported";
  if (input.status === "granted") return "granted";
  if (input.canAskAgain) return "request";
  return "blocked";
}

/**
 * `sortBy` for `MediaLibrary.getAssetsAsync` (legacy API).
 *
 * The legacy JS wrapper expects an array of `SortByValue` entries; each entry
 * is either a key string or a `[key, ascending]` pair. Passing a flat
 * `[key, false]` makes the wrapper stringify `false` as a second sort key and
 * throw `Invalid sortBy key: false`.
 */
export function gallerySortBy(): Array<["creationTime", boolean]> {
  return [["creationTime", false]];
}

/** Page size for `getAssetsAsync`; small enough to show the first tiles fast. */
export const GALLERY_PAGE_SIZE = 60;
