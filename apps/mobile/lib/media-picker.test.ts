import { describe, expect, it } from "vitest";

import {
  formatClipDuration,
  galleryItemsToUploadAssets,
  galleryKindOf,
  gallerySortBy,
  gridTileSize,
  indexToScrollOffset,
  mergeGalleryPage,
  pickerSendActionCopy,
  quickScrollGrabberY,
  quickScrollIndex,
  quickScrollLabel,
  resolveAccessState,
  scrollOffsetToIndex,
  selectedItems,
  selectionActionCopy,
  selectionPosition,
  sortAlbumsByRecency,
  toGalleryItem,
  toGalleryItems,
  toggleSelection,
  type DeviceAsset,
  type GalleryItem,
} from "./media-picker";

function asset(overrides: Partial<DeviceAsset> = {}): DeviceAsset {
  return {
    id: "a1",
    uri: "file:///dcim/a1.jpg",
    mediaType: "photo",
    filename: "a1.jpg",
    creationTime: Date.UTC(2026, 0, 10, 12, 0, 0),
    width: 1080,
    height: 1080,
    duration: 0,
    ...overrides,
  };
}

describe("gallerySortBy", () => {
  it("passes one nested [key, ascending] pair, never a flat key + boolean", () => {
    expect(gallerySortBy()).toEqual([["creationTime", false]]);
    const [first] = gallerySortBy();
    expect(typeof first).toBe("object");
    expect(first).toEqual(["creationTime", false]);
  });
});

describe("formatClipDuration", () => {  it("reads like a player chip", () => {
    expect(formatClipDuration(0)).toBe("0:00");
    expect(formatClipDuration(7.4)).toBe("0:07");
    expect(formatClipDuration(67)).toBe("1:07");
    expect(formatClipDuration(3723)).toBe("1:02:03");
  });

  it("says nothing when the device did not say", () => {
    expect(formatClipDuration(undefined)).toBe("");
    expect(formatClipDuration(null)).toBe("");
    expect(formatClipDuration(Number.NaN)).toBe("");
    expect(formatClipDuration(-4)).toBe("");
  });
});

describe("toGalleryItem(s)", () => {
  it("knows which media types get a tile", () => {
    expect(galleryKindOf("photo")).toBe("image");
    expect(galleryKindOf("video")).toBe("video");
    expect(galleryKindOf("audio")).toBeNull();
    expect(galleryKindOf("unknown")).toBeNull();
  });

  it("maps a video with its duration label and a photo without", () => {
    const video = toGalleryItem(
      asset({ id: "v1", mediaType: "video", duration: 12.6, filename: "v1.mp4" }),
    );
    expect(video?.kind).toBe("video");
    expect(video?.duration).toBe(12.6);
    expect(video?.durationLabel).toBe("0:13");
    const photo = toGalleryItem(asset());
    expect(photo?.kind).toBe("image");
    expect(photo?.durationLabel).toBe("");
  });

  it("drops audio, unknown and half-empty assets", () => {
    const items = toGalleryItems([
      asset({ id: "p1" }),
      asset({ id: "s1", mediaType: "audio", filename: "s1.m4a" }),
      asset({ id: "x1", mediaType: "unknown" }),
      asset({ id: "no-uri", uri: "" }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["p1"]);
  });

  it("dedupes by id and sorts newest first", () => {
    const items = toGalleryItems([
      asset({ id: "old", creationTime: 1_000 }),
      asset({ id: "new", creationTime: 5_000 }),
      asset({ id: "old", creationTime: 1_000 }),
      asset({ id: "mid", creationTime: 3_000 }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["new", "mid", "old"]);
  });

  it("treats a missing creation time as the oldest but still shows it", () => {
    const items = toGalleryItems([
      asset({ id: "dated", creationTime: 5_000 }),
      asset({ id: "undated", creationTime: 0 }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["dated", "undated"]);
    expect(items[1]?.creationTime).toBe(0);
  });
});

describe("mergeGalleryPage", () => {
  const item = (id: string): GalleryItem => ({
    id,
    uri: `file:///${id}.jpg`,
    kind: "image",
    duration: 0,
    durationLabel: "",
    creationTime: 0,
    filename: `${id}.jpg`,
  });

  it("appends without repeating the page overlap", () => {
    const merged = mergeGalleryPage([item("a"), item("b")], [item("b"), item("c")]);
    expect(merged.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
  });

  it("returns the same list for an empty page", () => {
    const current = [item("a")];
    expect(mergeGalleryPage(current, [])).toBe(current);
  });
});

describe("galleryItemsToUploadAssets", () => {
  it("hands the old picker shape downstream, in selection order", () => {
    const items = toGalleryItems([
      asset({ id: "p1", filename: "IMG_1.jpg", creationTime: 1 }),
      asset({
        id: "v1",
        mediaType: "video",
        filename: "clip.MP4",
        creationTime: 2,
      }),
    ]);
    // `toGalleryItems` is newest first; the upload keeps the passed order.
    const assets = galleryItemsToUploadAssets([items[1]!, items[0]!]);
    expect(assets).toEqual([
      { uri: "file:///dcim/a1.jpg", name: "IMG_1.jpg", type: "image/jpeg" },
      { uri: "file:///dcim/a1.jpg", name: "clip.MP4", type: "video/mp4" },
    ]);
  });

  it("invents a name with a real extension when the device gave none", () => {
    const [photo, video] = galleryItemsToUploadAssets([
      {
        id: "x 1",
        uri: "file:///x",
        kind: "image",
        duration: 0,
        durationLabel: "",
        creationTime: 0,
        filename: "",
      },
      {
        id: "y2",
        uri: "file:///y",
        kind: "video",
        duration: 3,
        durationLabel: "0:03",
        creationTime: 0,
        filename: "",
      },
    ]);
    expect(photo?.name).toBe("photo-x1.jpg");
    expect(photo?.type).toBe("image/jpeg");
    expect(video?.name).toBe("video-y2.mp4");
    expect(video?.type).toBe("video/mp4");
  });

  it("keeps a heic name and MIME instead of pretending it is a jpeg", () => {
    const [asset] = galleryItemsToUploadAssets([
      {
        id: "h1",
        uri: "file:///h1.heic",
        kind: "image",
        duration: 0,
        durationLabel: "",
        creationTime: 0,
        filename: "IMG_9.HEIC",
      },
    ]);
    expect(asset?.type).toBe("image/heic");
  });
});

describe("selection", () => {
  it("toggles in tap order", () => {
    let state = toggleSelection([], "b", 10);
    state = toggleSelection(state, "a", 10);
    expect(state).toEqual(["b", "a"]);
    expect(selectionPosition(state, "b")).toBe(1);
    expect(selectionPosition(state, "a")).toBe(2);
    expect(selectionPosition(state, "c")).toBe(0);
    expect(toggleSelection(state, "b", 10)).toEqual(["a"]);
  });

  it("stops at the cap instead of silently evicting the first pick", () => {
    const full = toggleSelection(toggleSelection(["a"], "b", 2), "c", 2);
    expect(full).toEqual(["a", "b"]);
  });

  it("refuses to select when the composer has no room", () => {
    expect(toggleSelection([], "a", 0)).toEqual([]);
  });

  it("resolves to items, skipping ids that left the page", () => {
    const items = toGalleryItems([
      asset({ id: "a", creationTime: 1 }),
      asset({ id: "b", creationTime: 2 }),
    ]);
    expect(selectedItems(["b", "gone", "a"], items).map((item) => item.id)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("selectionActionCopy", () => {
  it("keeps the pinned top bar rendered but disabled at zero selected", () => {
    expect(selectionActionCopy({ count: 0 })).toEqual({
      status: "Pick photos to send",
      action: "Add",
      accessibilityLabel: "Add photos to the message",
      canCommit: false,
      canClear: false,
    });
  });

  it("enables the pink action as soon as one photo is selected", () => {
    expect(selectionActionCopy({ count: 1 })).toEqual({
      status: "1 selected",
      action: "Add photo",
      accessibilityLabel: "Add 1 photo to the message",
      canCommit: true,
      canClear: true,
    });
  });

  it("pluralises the action for multiple photos", () => {
    expect(selectionActionCopy({ count: 4 })).toEqual({
      status: "4 selected",
      action: "Add 4 photos",
      accessibilityLabel: "Add 4 photos to the message",
      canCommit: true,
      canClear: true,
    });
  });

  it("shows upload progress and blocks duplicate commits while uploading", () => {
    expect(selectionActionCopy({ count: 2, uploading: true })).toEqual({
      status: "Uploading…",
      action: "Add 2 photos",
      accessibilityLabel: "Uploading 2 photos",
      canCommit: false,
      canClear: false,
    });
    expect(selectionActionCopy({ count: 1, uploading: true }).accessibilityLabel).toBe(
      "Uploading 1 photo",
    );
  });

  it("clamps junk counts instead of exposing nonsense labels", () => {
    for (const count of [-3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const copy = selectionActionCopy({ count });
      expect(copy.status).toBe("Pick photos to send");
      expect(copy.canCommit).toBe(false);
    }
    expect(selectionActionCopy({ count: 2.9 }).status).toBe("2 selected");
  });
});

describe("pickerSendActionCopy", () => {
  it("offers no send button with nothing selected", () => {
    expect(pickerSendActionCopy(0)).toEqual({
      count: 0,
      canSend: false,
      label: "Send",
      accessibilityLabel: "Send photos",
    });
  });

  it("labels the top-right header pill with the selected count", () => {
    expect(pickerSendActionCopy(1)).toEqual({
      count: 1,
      canSend: true,
      label: "Send 1",
      accessibilityLabel: "Send 1 item",
    });
    expect(pickerSendActionCopy(6)).toEqual({
      count: 6,
      canSend: true,
      label: "Send 6",
      accessibilityLabel: "Send 6 items",
    });
  });

  it("clamps junk counts", () => {
    expect(pickerSendActionCopy(-2).canSend).toBe(false);
    expect(pickerSendActionCopy(Number.NaN).canSend).toBe(false);
    expect(pickerSendActionCopy(3.8).label).toBe("Send 3");
  });
});

describe("sortAlbumsByRecency", () => {
  it("puts the freshest album first and unknown ones last", () => {
    const sorted = sortAlbumsByRecency([
      { id: "1", title: "Camera", assetCount: 4, lastAssetAt: 100 },
      { id: "2", title: "Downloads", assetCount: 2 },
      { id: "3", title: "Screenshots", assetCount: 9, lastAssetAt: 900 },
    ]);
    expect(sorted.map((album) => album.id)).toEqual(["3", "1", "2"]);
  });

  it("breaks ties alphabetically", () => {
    const sorted = sortAlbumsByRecency([
      { id: "b", title: "Beta", assetCount: 1 },
      { id: "a", title: "Alpha", assetCount: 1 },
    ]);
    expect(sorted.map((album) => album.title)).toEqual(["Alpha", "Beta"]);
  });
});

describe("quick scroll", () => {
  const track = 300;
  const count = 31;

  it("maps the top and bottom of the track to the ends", () => {
    expect(quickScrollIndex(0, track, count)).toBe(0);
    expect(quickScrollIndex(track, track, count)).toBe(count - 1);
    expect(quickScrollIndex(track / 2, track, count)).toBe(15);
  });

  it("clamps a drag that leaves the track", () => {
    expect(quickScrollIndex(-80, track, count)).toBe(0);
    expect(quickScrollIndex(9_000, track, count)).toBe(count - 1);
  });

  it("survives a degenerate track", () => {
    expect(quickScrollIndex(10, 0, count)).toBe(0);
    expect(quickScrollIndex(10, track, 0)).toBe(0);
    expect(quickScrollIndex(10, track, 1)).toBe(0);
    expect(quickScrollGrabberY(5, 1, track)).toBe(0);
  });

  it("round-trips a grabber position back to its index", () => {
    for (const index of [0, 1, 7, 16, 30]) {
      const y = quickScrollGrabberY(index, count, track);
      expect(quickScrollIndex(y, track, count)).toBe(index);
    }
  });

  it("labels the bubble with a day or a month", () => {
    const now = new Date(2026, 5, 14, 18, 0, 0).getTime();
    expect(quickScrollLabel(new Date(2026, 5, 14, 8, 0, 0).getTime(), now)).toBe(
      "Today",
    );
    expect(quickScrollLabel(new Date(2026, 5, 13, 23, 0, 0).getTime(), now)).toBe(
      "Yesterday",
    );
    expect(quickScrollLabel(new Date(2026, 2, 2).getTime(), now)).toBe("Mar 2026");
    expect(quickScrollLabel(new Date(2024, 10, 2).getTime(), now)).toBe("Nov 2024");
    expect(quickScrollLabel(0, now)).toBe("");
    expect(quickScrollLabel(Number.NaN, now)).toBe("");
  });

  it("jumps by rows, not tiles", () => {
    expect(
      indexToScrollOffset({ index: 0, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(0);
    expect(
      indexToScrollOffset({ index: 2, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(8);
    expect(
      indexToScrollOffset({ index: 3, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(110);
    expect(
      indexToScrollOffset({ index: 30, columns: 3, tileSize: 100, gap: 2, paddingTop: 0 }),
    ).toBe(1020);
  });

  it("reads the top row back from a scroll offset", () => {
    expect(
      scrollOffsetToIndex({ offset: 0, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(0);
    expect(
      scrollOffsetToIndex({ offset: 110, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(3);
    expect(
      scrollOffsetToIndex({ offset: 218, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(6);
    expect(
      scrollOffsetToIndex({ offset: 5, columns: 3, tileSize: 100, gap: 2, paddingTop: 8 }),
    ).toBe(0);
  });
});

describe("gridTileSize", () => {
  it("fits three squares plus the gaps into the width", () => {
    expect(gridTileSize(360, 3, 2)).toBe(118);
    const tile = gridTileSize(360, 3, 2);
    expect(tile * 3 + 2 * 2).toBeLessThanOrEqual(360);
  });

  it("does not divide by zero", () => {
    expect(gridTileSize(0)).toBe(0);
    expect(gridTileSize(360, 0)).toBe(0);
  });
});

describe("resolveAccessState", () => {
  it("asks when the OS can still prompt", () => {
    expect(
      resolveAccessState({ platform: "android", status: "undetermined", canAskAgain: true }),
    ).toBe("request");
    expect(
      resolveAccessState({ platform: "ios", status: "denied", canAskAgain: true }),
    ).toBe("request");
  });

  it("sends the user to Settings once the OS stops prompting", () => {
    expect(
      resolveAccessState({ platform: "android", status: "denied", canAskAgain: false }),
    ).toBe("blocked");
    expect(
      resolveAccessState({ platform: "ios", status: "undetermined", canAskAgain: false }),
    ).toBe("blocked");
  });

  it("is done as soon as the permission is granted", () => {
    expect(
      resolveAccessState({ platform: "android", status: "granted", canAskAgain: false }),
    ).toBe("granted");
  });

  it("marks web as unsupported so the system picker is used", () => {
    expect(
      resolveAccessState({ platform: "web", status: "granted", canAskAgain: true }),
    ).toBe("unsupported");
  });
});
