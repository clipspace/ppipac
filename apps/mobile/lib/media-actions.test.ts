import { describe, expect, it } from "vitest";

import { canSave, canShare, mediaExportable, type MediaExportInput } from "./media-actions";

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
