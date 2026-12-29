import type { MediaRef } from "@ppipac/contracts";
import { describe, expect, it } from "vitest";

import {
  createStagedDraftStore,
  decodeStagedDrafts,
  isSendableStaged,
  STAGED_DRAFTS_KEY,
  textAfterSend,
  toStagedDraft,
  uploadSummary,
  withoutQueued,
  withoutSent,
  type StagedLike,
} from "./staged-draft";
import type { UploadAsset } from "./types";

const file = (name: string): UploadAsset => ({
  uri: `file:///cache/${name}`,
  name,
  type: "image/jpeg",
});

function staged(key: string, over: Partial<StagedLike> = {}): StagedLike {
  return {
    key,
    media: null,
    file: file(`${key}.jpg`),
    name: `${key}.jpg`,
    kind: "image",
    upload: { phase: "uploading", progress: 0.4 },
    ...over,
  };
}

const media = { id: "m1", kind: "image" } as unknown as MediaRef;

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => void data.set(key, value),
    removeItem: async (key: string) => void data.delete(key),
  };
}

describe("sending while uploading", () => {
  it("can send a running upload but not a refused one", () => {
    expect(isSendableStaged(staged("a"))).toBe(true);
    expect(isSendableStaged(staged("a", { media, file: undefined }))).toBe(true);
    expect(
      isSendableStaged(staged("a", { upload: { phase: "failed", progress: 0.4 } })),
    ).toBe(false);
  });

  it("keeps what was not part of the send", () => {
    const strip = [staged("a"), staged("failed"), staged("later")];
    expect(withoutSent(strip, ["a"]).map((item) => item.key)).toEqual([
      "failed",
      "later",
    ]);
  });

  it("keeps text typed after Send", () => {
    expect(textAfterSend("caption", "caption")).toBe("");
    expect(textAfterSend("caption next", "caption")).toBe("next");
    expect(textAfterSend("other", "caption")).toBe("other");
    expect(textAfterSend("next", "")).toBe("next");
  });

  it("describes the file that is uploading now", () => {
    expect(
      uploadSummary([
        staged("a", { media, upload: { phase: "done", progress: 1 } }),
        staged("b"),
        staged("c", { upload: { phase: "uploading", progress: 0 } }),
      ]),
    ).toEqual({ index: 2, total: 3, progress: 40 });
    expect(
      uploadSummary([staged("a", { upload: { phase: "done", progress: 1 } })]),
    ).toBeNull();
  });
});

describe("staged draft store", () => {
  it("survives an app restart and stays with its own chat", async () => {
    const storage = memory();
    await createStagedDraftStore(storage).save(
      "chat-1",
      toStagedDraft([staged("a")], true),
    );
    const restarted = createStagedDraftStore(storage);
    expect(await restarted.read("chat-2")).toBeNull();
    const draft = await restarted.read("chat-1");
    expect(draft?.viewOnce).toBe(true);
    expect(draft?.items[0]?.file?.uri).toBe("file:///cache/a.jpg");
  });

  it("drops a file that is gone from the phone", async () => {
    const store = createStagedDraftStore(memory(), async (uri) =>
      uri.endsWith("b.jpg"),
    );
    await store.save("chat-1", toStagedDraft([staged("a"), staged("b")], false));
    expect((await store.read("chat-1"))?.items.map((item) => item.name)).toEqual([
      "b.jpg",
    ]);
  });

  it("waits for a send in progress before giving the attachments back", async () => {
    const store = createStagedDraftStore(memory());
    await store.save("chat-1", toStagedDraft([staged("a")], false));
    let finish: () => void = () => {};
    store.trackSubmission(
      "chat-1",
      new Promise<void>((resolve) => {
        finish = resolve;
      }).then(() => store.save("chat-1", toStagedDraft([], false))),
    );
    expect(store.submission("chat-1")).not.toBeNull();
    const reopened = store.read("chat-1");
    finish();
    expect(await reopened).toBeNull();
    expect(store.submission("chat-1")).toBeNull();
    expect(store.submission("chat-2")).toBeNull();
  });

  it("does not store browser handles and clears on sign-out", async () => {
    const storage = memory();
    const store = createStagedDraftStore(storage);
    await store.save(
      "chat-1",
      toStagedDraft(
        [staged("a", { file: { ...file("a.jpg"), uri: "blob:https://x/1" } })],
        false,
      ),
    );
    expect(decodeStagedDrafts(storage.data.get(STAGED_DRAFTS_KEY)!).size).toBe(0);
    expect(await store.read("chat-1")).not.toBeNull();
    await store.clear();
    expect(await store.read("chat-1")).toBeNull();
    expect(storage.data.has(STAGED_DRAFTS_KEY)).toBe(false);
  });

  it("does not offer again what the outbox already has after a crash", async () => {
    const storage = memory();
    // Send was pressed with two photos; the app died with the first one queued.
    await createStagedDraftStore(storage).save(
      "chat-1",
      toStagedDraft(
        [staged("a", { clientId: "id-a" }), staged("b", { clientId: "id-b" })],
        true,
        { text: "caption", clientId: "id-a" },
      ),
    );
    const draft = (await createStagedDraftStore(storage).read("chat-1"))!;
    const left = withoutQueued(draft, new Set(["id-a"]));
    expect(left.items.map((item) => item.clientId)).toEqual(["id-b"]);
    expect(left.textSent).toBe(true);
    // View once went with the first photo.
    expect(left.viewOnce).toBe(false);
    // Nothing queued: everything returns with its id, so a repeat is deduped.
    const all = withoutQueued(draft, new Set());
    expect(all.items.map((item) => item.clientId)).toEqual(["id-a", "id-b"]);
    expect(all).toMatchObject({ viewOnce: true, textSent: false });
  });

  it("lets go of a message once it was delivered", async () => {
    const storage = memory();
    const store = createStagedDraftStore(storage);
    await store.save(
      "chat-1",
      toStagedDraft(
        [staged("a", { clientId: "id-a" }), staged("b", { clientId: "id-b" })],
        false,
        { text: "caption", clientId: "id-a" },
      ),
    );
    expect(await store.release("chat-1", "other")).toBeNull();
    expect(await store.release("chat-2", "id-a")).toBeNull();
    expect(await store.release("chat-1", "id-a")).toBe("caption");
    expect((await store.read("chat-1"))?.items.map((item) => item.name)).toEqual([
      "b.jpg",
    ]);
    expect(await store.release("chat-1", "id-b")).toBeNull();
    expect(await store.read("chat-1")).toBeNull();
  });

  it("remembers a text without attachments that was being saved", async () => {
    const storage = memory();
    const sending = { text: "hi", clientId: "id-t" };
    await createStagedDraftStore(storage).save(
      "chat-1",
      toStagedDraft([], false, sending),
    );
    const store = createStagedDraftStore(storage);
    expect((await store.read("chat-1"))?.sending).toEqual(sending);
    expect(await store.release("chat-1", "id-t")).toBe("hi");
    expect(await store.read("chat-1")).toBeNull();
  });

  it("ignores a damaged document", () => {
    expect(decodeStagedDrafts("{oops").size).toBe(0);
    expect(decodeStagedDrafts('{"c":{"items":[{"name":1}]}}').size).toBe(0);
  });
});
