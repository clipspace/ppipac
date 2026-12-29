import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearDraftAttachments,
  heldDraft,
  holdDraft,
  readDraftAttachment,
  writeDraftAttachment,
} from "./draft-attachments";

beforeEach(() => clearDraftAttachments());

it("keeps a chosen file with its own chat until it is sent or signed out", () => {
  const file = new File(["a"], "a.png", { type: "image/png" });
  writeDraftAttachment("chat-a", { file, kind: null, viewOnce: true });
  expect(readDraftAttachment("chat-a")).toEqual({ file, kind: null, viewOnce: true });
  expect(readDraftAttachment("chat-b")).toBeNull();
  expect(readDraftAttachment(undefined)).toBeNull();
  writeDraftAttachment("chat-a", null);
  expect(readDraftAttachment("chat-a")).toBeNull();
  writeDraftAttachment("chat-b", { file, kind: "sticker", viewOnce: false });
  clearDraftAttachments();
  expect(readDraftAttachment("chat-b")).toBeNull();
});

describe("scheduling a draft while another chat is opened", () => {
  const file = new File(["a"], "a.png", { type: "image/png" });
  const attachment = { file, kind: null, viewOnce: false };

  function schedule() {
    let finish!: (ok: boolean) => void;
    let fail!: (error: unknown) => void;
    const accepted = new Promise<boolean>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    writeDraftAttachment("chat-a", attachment);
    holdDraft("chat-a", { text: "caption", attachment }, accepted);
    return { finish, fail };
  }

  it("does not offer the file again while it is handed over or after", async () => {
    const { finish } = schedule();
    // The composer opened on return starts empty and knows why.
    expect(readDraftAttachment("chat-a")).toBeNull();
    const back = heldDraft("chat-a");
    expect(back).not.toBeNull();
    expect(heldDraft("chat-b")).toBeNull();
    finish(true);
    expect(await back).toBeNull();
    expect(readDraftAttachment("chat-a")).toBeNull();
    expect(heldDraft("chat-a")).toBeNull();
  });

  it("gives text and file back when scheduling fails", async () => {
    for (const end of ["refused", "threw"] as const) {
      const { finish, fail } = schedule();
      const back = heldDraft("chat-a");
      if (end === "refused") finish(false);
      else fail(new Error("offline"));
      expect(await back).toEqual({ text: "caption", attachment });
      // The same file object, so it can be sent or scheduled again.
      expect(readDraftAttachment("chat-a")?.file).toBe(file);
      expect(heldDraft("chat-a")).toBeNull();
    }
  });

  it("keeps a newer file chosen meanwhile", async () => {
    const { finish } = schedule();
    const newer = { file: new File(["b"], "b.png"), kind: null, viewOnce: false };
    writeDraftAttachment("chat-a", newer);
    const back = heldDraft("chat-a");
    finish(false);
    await back;
    expect(readDraftAttachment("chat-a")).toEqual(newer);
  });
});

it("a reload never brings back a chosen file next to the queued one", async () => {
  const file = new File(["a"], "a.png");
  writeDraftAttachment("chat-a", { file, kind: null, viewOnce: false });
  // The page dies after the outbox was saved but before the composer cleared.
  vi.resetModules();
  const reloaded = await import("./draft-attachments");
  expect(reloaded.readDraftAttachment("chat-a")).toBeNull();
});
