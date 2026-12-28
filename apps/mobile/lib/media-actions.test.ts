import { describe, expect, it } from "vitest";

import {
  canSave,
  canShare,
  exportReveal,
  mediaExportable,
  showsKeptViewOnceCopy,
  type MediaExportInput,
} from "./media-actions";

const ordinary: MediaExportInput = {
  hasMedia: true,
  kind: "image",
  viewOnce: false,
  viewed: false,
  opened: false,
  revealed: false,
  deleted: false,
  keepViewOnce: false,
};

const viewOnce: MediaExportInput = { ...ordinary, viewOnce: true };

describe("canSave / canShare", () => {
  it("offers both actions for ordinary media", () => {
    expect(canSave(ordinary)).toBe(true);
    expect(canShare(ordinary)).toBe(true);
  });

  it("offers both actions for a sticker", () => {
    const sticker: MediaExportInput = { ...ordinary, kind: "sticker" };
    expect(canSave(sticker)).toBe(true);
    expect(canShare(sticker)).toBe(true);
  });

  it("offers both actions for a video's poster frame", () => {
    const poster: MediaExportInput = { ...ordinary, kind: "video" };
    expect(canSave(poster)).toBe(true);
    expect(canShare(poster)).toBe(true);
  });

  it("refuses an unopened view-once photo, even with keep turned on", () => {
    expect(canSave(viewOnce)).toBe(false);
    expect(canShare(viewOnce)).toBe(false);
    expect(canSave({ ...viewOnce, keepViewOnce: true })).toBe(false);
    expect(canShare({ ...viewOnce, keepViewOnce: true })).toBe(false);
  });

  it("refuses an opened view-once photo when the account does not keep it", () => {
    expect(canSave({ ...viewOnce, viewed: true })).toBe(false);
    expect(canShare({ ...viewOnce, opened: true })).toBe(false);
    expect(
      canShare({ ...viewOnce, viewed: true, opened: true, keepViewOnce: false }),
    ).toBe(false);
  });

  it("offers both actions for an opened view-once photo the account keeps", () => {
    expect(canSave({ ...viewOnce, viewed: true, keepViewOnce: true })).toBe(true);
    expect(canShare({ ...viewOnce, opened: true, keepViewOnce: true })).toBe(true);
    expect(
      canSave({ ...viewOnce, viewed: true, opened: true, keepViewOnce: true }),
    ).toBe(true);
  });

  it("offers both actions for a revealed archived copy", () => {
    const revealed: MediaExportInput = {
      ...viewOnce,
      deleted: true,
      revealed: true,
    };
    expect(canSave(revealed)).toBe(true);
    expect(canShare(revealed)).toBe(true);
    // Revealed ordinary media (the reveal action also covers deleted photos).
    expect(canSave({ ...ordinary, deleted: true, revealed: true })).toBe(true);
  });

  it("refuses a deleted photo whose copy was not revealed", () => {
    expect(canSave({ ...ordinary, deleted: true })).toBe(false);
    expect(canShare({ ...ordinary, deleted: true })).toBe(false);
    expect(
      canSave({ ...ordinary, deleted: true, hasMedia: false }),
    ).toBe(false);
  });

  it("refuses when the message has no media at all", () => {
    expect(canSave({ ...ordinary, hasMedia: false })).toBe(false);
    expect(canShare({ ...viewOnce, hasMedia: false, revealed: true })).toBe(false);
  });

  it("never widens the view-once gate through reveal and keep together", () => {
    // Every combination of the two flags either leaves media reachable or not;
    // there is no third state where a spent view becomes saveable.
    const spent = { ...viewOnce, viewed: true, opened: true };
    expect(mediaExportable(spent)).toBe(false);
    expect(mediaExportable({ ...spent, keepViewOnce: true })).toBe(true);
    expect(mediaExportable({ ...spent, revealed: true })).toBe(true);
  });
});

describe("exportReveal", () => {
  it("freezes reveal=1 for an opened view-once media the server keeps", () => {
    // `opened` alone is enough: the export must not wait for `viewed_at` to
    // arrive over the socket and hit a 410 window in between.
    expect(
      exportReveal({ ...viewOnce, opened: true, keepViewOnce: true }),
    ).toBe(true);
    expect(
      exportReveal({ ...viewOnce, viewed: true, keepViewOnce: true }),
    ).toBe(true);
    expect(
      exportReveal({ ...viewOnce, viewed: true, opened: true, keepViewOnce: true }),
    ).toBe(true);
  });

  it("never reveals an unopened, spent-unkept or ordinary item", () => {
    expect(exportReveal({ ...viewOnce, keepViewOnce: true })).toBe(false);
    expect(exportReveal({ ...viewOnce, opened: true, keepViewOnce: false })).toBe(
      false,
    );
    expect(exportReveal({ ...ordinary, opened: true })).toBe(false);
    expect(exportReveal({ ...ordinary, viewed: true })).toBe(false);
  });

  it("keeps reveal for an explicitly revealed archived copy", () => {
    expect(
      exportReveal({ ...viewOnce, deleted: true, revealed: true }),
    ).toBe(true);
    expect(
      exportReveal({ ...ordinary, deleted: true, revealed: true }),
    ).toBe(true);
  });

  it("covers a video view-once export the same way as a photo", () => {
    const video: MediaExportInput = { ...viewOnce, kind: "video" };
    expect(canSave({ ...video, opened: true, keepViewOnce: true })).toBe(true);
    expect(exportReveal({ ...video, opened: true, keepViewOnce: true })).toBe(
      true,
    );
    expect(exportReveal({ ...video, keepViewOnce: true })).toBe(false);
  });
});

describe("showsKeptViewOnceCopy", () => {
  it("only labels a spent view-once item when the account keeps archived copies", () => {
    expect(
      showsKeptViewOnceCopy({
        viewOnce: true,
        viewed: true,
        opened: true,
        revealed: false,
        keepViewOnce: false,
      }),
    ).toBe(false);
    expect(
      showsKeptViewOnceCopy({
        viewOnce: true,
        viewed: false,
        opened: true,
        revealed: false,
        keepViewOnce: false,
      }),
    ).toBe(false);
    expect(
      showsKeptViewOnceCopy({
        viewOnce: true,
        viewed: true,
        opened: true,
        revealed: false,
        keepViewOnce: true,
      }),
    ).toBe(true);
    expect(
      showsKeptViewOnceCopy({
        viewOnce: true,
        viewed: false,
        opened: false,
        revealed: true,
        keepViewOnce: true,
      }),
    ).toBe(true);
  });

  it("never labels unopened view-once or ordinary media", () => {
    expect(
      showsKeptViewOnceCopy({
        viewOnce: true,
        viewed: false,
        opened: false,
        revealed: false,
        keepViewOnce: true,
      }),
    ).toBe(false);
    expect(
      showsKeptViewOnceCopy({
        viewOnce: false,
        viewed: true,
        opened: true,
        revealed: true,
        keepViewOnce: true,
      }),
    ).toBe(false);
  });
});
