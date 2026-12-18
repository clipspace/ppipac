import { beforeEach, describe, expect, it } from "vitest";
import type { ShareIntentFile } from "expo-share-intent";

import {
  clearSharedAssets,
  initialUploadQueue,
  normalizeSharedText,
  peekSharedAssets,
  planSharedSend,
  shareIntentEnabled,
  shareIntentFromPayloads,
  shareIntentFromSharedPayload,
  shareIntentHasContent,
  sharedAssetsFromFiles,
  stagedGlyph,
  stashSharedAssets,
  takeSharedAssets,
} from "./share-intent";

function file(overrides: Partial<ShareIntentFile> = {}): ShareIntentFile {
  return {
    fileName: "notes.pdf",
    mimeType: "application/pdf",
    path: "content://downloads/1",
    size: 2048,
    width: null,
    height: null,
    duration: null,
    ...overrides,
  };
}

beforeEach(() => {
  clearSharedAssets();
});

describe("sharedAssetsFromFiles", () => {
  it("maps a shared file to the uploader's asset shape", () => {
    expect(sharedAssetsFromFiles([file()])).toEqual([
      {
        uri: "content://downloads/1",
        name: "notes.pdf",
        type: "application/pdf",
        size: 2048,
      },
    ]);
  });

  it("accepts every file type, not a whitelist", () => {
    const assets = sharedAssetsFromFiles([
      file({ fileName: "archive.zip", mimeType: "application/zip" }),
      file({ fileName: "app.apk", mimeType: "application/vnd.android.package-archive" }),
      file({ fileName: "clip.mp4", mimeType: "video/mp4" }),
    ]);
    expect(assets.map((asset) => asset.type)).toEqual([
      "application/zip",
      "application/vnd.android.package-archive",
      "video/mp4",
    ]);
  });

  it("invents a name with an extension when Android sent none", () => {
    const [asset] = sharedAssetsFromFiles([
      file({ fileName: "", mimeType: "application/zip" }),
    ]);
    expect(asset?.name).toBe("shared-1.zip");
  });

  it("drops files without a URI and tolerates a missing size", () => {
    const assets = sharedAssetsFromFiles([
      file({ path: "" }),
      file({ path: "content://downloads/2", size: null }),
    ]);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.size).toBeUndefined();
    expect(sharedAssetsFromFiles(null)).toEqual([]);
  });
});

describe("shareIntentFromPayloads", () => {
  it("turns one gallery image into a media intent with a named file", () => {
    const intent = shareIntentFromPayloads([
      {
        value: "content://media/external/images/media/1001",
        shareType: "image",
        mimeType: "image/jpeg",
      },
    ]);
    expect(intent.type).toBe("media");
    expect(intent.files).toEqual([
      {
        path: "content://media/external/images/media/1001",
        mimeType: "image/jpeg",
        fileName: "shared-1.jpg",
        size: null,
        width: null,
        height: null,
        duration: null,
      },
    ]);
    expect(shareIntentHasContent(intent)).toBe(true);
  });

  it("keeps every file from a multi-image share in order", () => {
    const intent = shareIntentFromPayloads([
      {
        value: "content://media/external/images/media/1",
        shareType: "image",
        mimeType: "image/png",
      },
      {
        value: "content://media/external/images/media/2",
        shareType: "image",
        mimeType: "image/png",
      },
    ]);
    expect(intent.type).toBe("media");
    expect(intent.files?.map((file) => file.path)).toEqual([
      "content://media/external/images/media/1",
      "content://media/external/images/media/2",
    ]);
    expect(intent.files?.map((file) => file.fileName)).toEqual([
      "shared-1.png",
      "shared-2.png",
    ]);
  });

  it("handles non-image files and uses a filename carried by the URI", () => {
    const intent = shareIntentFromPayloads([
      {
        value: "content://com.android.providers.downloads.documents/document/report.pdf",
        shareType: "file",
        mimeType: "application/pdf",
      },
      {
        value: "content://downloads/my_downloads/notes%20final.txt",
        shareType: "file",
        mimeType: "text/plain",
      },
    ]);
    expect(intent.type).toBe("file");
    expect(intent.files?.map((file) => file.fileName)).toEqual([
      "report.pdf",
      "notes final.txt",
    ]);
    expect(intent.files?.map((file) => file.mimeType)).toEqual([
      "application/pdf",
      "text/plain",
    ]);
  });

  it("keeps shared text without inventing files", () => {
    const intent = shareIntentFromPayloads([
      { value: "hello there", shareType: "text", mimeType: "text/plain" },
    ]);
    expect(intent).toEqual({
      files: null,
      text: "hello there",
      webUrl: null,
      type: "text",
    });
    expect(shareIntentHasContent(intent)).toBe(true);
  });

  it("reports nothing for an empty or uri-less payload list", () => {
    const empty = shareIntentFromPayloads([]);
    expect(shareIntentHasContent(empty)).toBe(false);
    expect(empty.files).toBeNull();
    expect(shareIntentHasContent(shareIntentFromPayloads(null))).toBe(false);
    expect(
      shareIntentFromPayloads([
        { value: "", shareType: "image", mimeType: "image/png" },
      ]).files,
    ).toBeNull();
  });
});

describe("shareIntentFromSharedPayload", () => {
  it("keeps text and files together from a structured native payload", () => {
    const intent = shareIntentFromSharedPayload({
      files: [
        {
          value: "content://media/external/images/media/9",
          shareType: "image",
          mimeType: "image/jpeg",
        },
      ],
      text: "https://example.com/post",
    });
    expect(intent.type).toBe("media");
    expect(intent.text).toBe("https://example.com/post");
    expect(intent.files?.map((item) => item.path)).toEqual([
      "content://media/external/images/media/9",
    ]);
    expect(shareIntentHasContent(intent)).toBe(true);
  });

  it("keeps a file-only payload on the existing path", () => {
    const intent = shareIntentFromSharedPayload({
      files: [
        {
          value: "content://downloads/report.pdf",
          shareType: "file",
          mimeType: "application/pdf",
        },
      ],
      text: null,
    });
    expect(intent.type).toBe("file");
    expect(intent.text).toBeNull();
    expect(intent.files).toHaveLength(1);
  });

  it("treats whitespace-only text as empty and URL text as-is", () => {
    expect(
      shareIntentFromSharedPayload({ files: [], text: "   \n\t" }).text,
    ).toBeNull();
    expect(
      shareIntentFromSharedPayload({
        files: [],
        text: "https://example.com/a?b=1",
      }).text,
    ).toBe("https://example.com/a?b=1");
  });
});

describe("shared payload send planning", () => {
  const asset = {
    uri: "file:///a.png",
    name: "a.png",
    type: "image/png",
  };

  it("plans text-only, files-only, both and empty payloads", () => {
    expect(planSharedSend({ text: "hello", assets: [] })).toEqual({
      text: "hello",
      assets: [],
      hasContent: true,
    });
    expect(planSharedSend({ text: null, assets: [asset] })).toEqual({
      text: null,
      assets: [asset],
      hasContent: true,
    });
    expect(planSharedSend({ text: "hi", assets: [asset] })).toEqual({
      text: "hi",
      assets: [asset],
      hasContent: true,
    });
    expect(planSharedSend({ text: "   ", assets: [] })).toEqual({
      text: null,
      assets: [],
      hasContent: false,
    });
  });

  it("keeps long text and URLs intact while trimming outer whitespace", () => {
    const long = `${"line of shared text ".repeat(100)}end`;
    const planned = planSharedSend({ text: `  ${long}\n`, assets: [] });
    expect(planned.text).toBe(long);
    expect(planned.hasContent).toBe(true);
    expect(normalizeSharedText("  https://example.com/x  ")).toBe(
      "https://example.com/x",
    );
  });
});

describe("shareIntentEnabled", () => {
  it("is on when the APK has the module on a device", () => {
    expect(shareIntentEnabled({ platform: "android", nativeModule: {} })).toBe(true);
    expect(shareIntentEnabled({ platform: "ios", nativeModule: {} })).toBe(true);
  });

  it("stays off on APK 38, where the module is absent", () => {
    expect(shareIntentEnabled({ platform: "android", nativeModule: null })).toBe(false);
  });

  it("stays off on the web even if a module resolves", () => {
    expect(shareIntentEnabled({ platform: "web", nativeModule: {} })).toBe(false);
  });
});

describe("the share stash", () => {
  const assets = [{ uri: "file:///a.pdf", name: "a.pdf", type: "application/pdf" }];

  it("hands the assets to the chat that was picked, once", () => {
    stashSharedAssets("chat-1", assets);
    expect(takeSharedAssets("chat-1")).toEqual(assets);
    expect(takeSharedAssets("chat-1")).toEqual([]);
    expect(peekSharedAssets()).toBeNull();
  });

  it("does not leak into another chat", () => {
    stashSharedAssets("chat-1", assets);
    expect(takeSharedAssets("chat-2")).toEqual([]);
    expect(peekSharedAssets()?.chatId).toBe("chat-1");
  });

  it("replaces an older share instead of merging two batches", () => {
    stashSharedAssets("chat-1", assets);
    stashSharedAssets("chat-2", [{ uri: "file:///b.zip", name: "b.zip", type: "application/zip" }]);
    expect(takeSharedAssets("chat-1")).toEqual([]);
    expect(takeSharedAssets("chat-2")[0]?.name).toBe("b.zip");
  });

  it("ignores an empty batch", () => {
    stashSharedAssets("chat-1", []);
    expect(peekSharedAssets()).toBeNull();
  });
});

describe("initialUploadQueue", () => {
  const explicit = [{ uri: "file:///x.png", name: "x.png", type: "image/png" }];
  const shared = [{ uri: "file:///s.pdf", name: "s.pdf", type: "application/pdf" }];

  it("prefers explicit initialAssets and leaves the stash alone", () => {
    stashSharedAssets("chat-1", shared);
    expect(initialUploadQueue(explicit, "chat-1")).toEqual(explicit);
    expect(takeSharedAssets("chat-1")).toEqual(shared);
  });

  it("falls back to the stash for the matching chat", () => {
    stashSharedAssets("chat-1", shared);
    expect(initialUploadQueue(undefined, "chat-1")).toEqual(shared);
  });

  it("returns nothing when the stash belongs to another chat", () => {
    stashSharedAssets("chat-1", shared);
    expect(initialUploadQueue(undefined, "chat-2")).toEqual([]);
  });
});

describe("stagedGlyph", () => {
  it("draws a document as a document, not as a photo", () => {
    expect(stagedGlyph("document")).toBe("document");
    expect(stagedGlyph("audio")).toBe("audio");
    expect(stagedGlyph("video")).toBe("video");
    expect(stagedGlyph("image")).toBe("image");
    expect(stagedGlyph(undefined)).toBe("image");
  });
});
