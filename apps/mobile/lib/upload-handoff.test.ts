import type { MediaRef } from "@ppipac/contracts";
import { beforeEach, describe, expect, it } from "vitest";

import {
  forgetUploads,
  handOffUpload,
  rememberedUpload,
  rememberUpload,
  takeHandedUpload,
} from "./upload-handoff";

const ref = (id: string) => ({ id }) as unknown as MediaRef;

describe("upload hand-off", () => {
  beforeEach(() => forgetUploads());

  it("gives the running upload to the message that carries the file", async () => {
    let finish: (media: MediaRef) => void = () => {};
    void rememberUpload(
      "file:///a.jpg",
      new Promise<MediaRef>((resolve) => {
        finish = resolve;
      }),
    );
    handOffUpload("client-1", "file:///a.jpg");
    const taken = takeHandedUpload("client-1");
    finish(ref("m1"));
    expect((await taken)?.id).toBe("m1");
  });

  it("uses one upload for one message only", async () => {
    void rememberUpload("file:///a.jpg", Promise.resolve(ref("m1")));
    handOffUpload("client-1", "file:///a.jpg");
    handOffUpload("client-2", "file:///a.jpg");
    expect(await takeHandedUpload("client-2")).toBeNull();
    expect((await takeHandedUpload("client-1"))?.id).toBe("m1");
    expect(await takeHandedUpload("client-1")).toBeNull();
  });

  it("lets a reopened chat join an upload until a message takes it", async () => {
    void rememberUpload("file:///a.jpg", Promise.resolve(ref("m1")));
    expect((await rememberedUpload("file:///a.jpg"))?.id).toBe("m1");
    expect(rememberedUpload("file:///b.jpg")).toBeNull();
    handOffUpload("client-1", "file:///a.jpg");
    expect(rememberedUpload("file:///a.jpg")).toBeNull();
  });

  it("falls back to a fresh upload when the first one fails", async () => {
    const failing = Promise.reject(new Error("offline"));
    rememberUpload("file:///a.jpg", failing).catch(() => undefined);
    handOffUpload("client-1", "file:///a.jpg");
    expect(await takeHandedUpload("client-1")).toBeNull();
  });
});
