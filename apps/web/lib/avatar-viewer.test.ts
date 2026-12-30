import { describe, expect, it, vi } from "vitest";

import {
  AVATAR_ZOOM_MAX,
  AVATAR_ZOOM_MIN,
  avatarFileName,
  clampAvatarPan,
  clampAvatarZoom,
  fullAvatarPath,
  loadViewerPhoto,
  nextAvatarZoom,
} from "./avatar-viewer";
import { chatAvatarPath, senderAvatarPath } from "./avatars";

describe("full-size avatar path", () => {
  it("asks for the full variant of chat and sender photos", () => {
    expect(fullAvatarPath(chatAvatarPath("c 1"))).toBe(
      "/chats/c%201/avatar?size=full",
    );
    expect(fullAvatarPath(senderAvatarPath("c", "1@lid"))).toBe(
      "/chats/c/senders/1%40lid/avatar?size=full",
    );
    expect(fullAvatarPath("/a?v=1")).toBe("/a?v=1&size=full");
  });
});

describe("saved photo name", () => {
  it("uses the person's name and the real image type", () => {
    expect(avatarFileName("Žofie Nováková", "image/png")).toBe("Žofie Nováková.png");
    expect(avatarFileName("Ada", "image/webp; q=1")).toBe("Ada.webp");
  });

  it("never produces a path, a hidden file or an empty name", () => {
    expect(avatarFileName("../a/b", "image/jpeg")).toBe("a b.jpg");
    expect(avatarFileName("a\u202Egpj\n", "image/jpeg")).toBe("a gpj.jpg");
    expect(avatarFileName("  ", "")).toBe("photo.jpg");
    expect(avatarFileName("x".repeat(500), "image/gif")).toHaveLength(84);
  });
});

describe("viewer photo", () => {
  const small = new Blob(["s"], { type: "image/jpeg" });
  const big = new Blob(["bigger"], { type: "image/jpeg" });

  it("requests only the full variant when it is available", async () => {
    const fetchBlob = vi.fn(async (_path: string) => ({ blob: big, full: true }));
    await expect(loadViewerPhoto("/p", fetchBlob)).resolves.toEqual({
      blob: big,
      full: true,
    });
    expect(fetchBlob.mock.calls.map(([path]) => path)).toEqual(["/p?size=full"]);
  });

  it("falls back to the list photo when full fails or is empty", async () => {
    for (const answer of [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve({ blob: new Blob([]), full: true }),
    ]) {
      const photo = await loadViewerPhoto("/p", (path) =>
        path === "/p" ? Promise.resolve({ blob: small, full: true }) : answer(),
      );
      expect(photo).toEqual({ blob: small, full: false });
    }
  });

  it("says so when the server could not get the original", async () => {
    const fetchPhoto = vi.fn(async () => ({ blob: small, full: false }));
    await expect(loadViewerPhoto("/p", fetchPhoto)).resolves.toEqual({
      blob: small,
      full: false,
    });
    expect(fetchPhoto).toHaveBeenCalledTimes(1);
  });

  it("does not fall back after the viewer was closed", async () => {
    const controller = new AbortController();
    const fetchBlob = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(
      loadViewerPhoto("/p", fetchBlob, controller.signal),
    ).rejects.toThrow("aborted");
    expect(fetchBlob).toHaveBeenCalledTimes(1);
  });
});

describe("viewer zoom", () => {
  it("keeps zoom inside the supported range", () => {
    expect(clampAvatarZoom(0.2)).toBe(AVATAR_ZOOM_MIN);
    expect(clampAvatarZoom(9)).toBe(AVATAR_ZOOM_MAX);
    expect(clampAvatarZoom(Number.NaN)).toBe(AVATAR_ZOOM_MIN);
    expect(nextAvatarZoom(1, 0.5)).toBe(1.5);
    expect(nextAvatarZoom(3.5, 1)).toBe(4);
    expect(nextAvatarZoom(1, -1)).toBe(1);
  });

  it("pans only inside the zoomed photo and never at rest", () => {
    expect(clampAvatarPan({ x: 40, y: -20 }, 1, 400, 400)).toEqual({
      x: 0,
      y: 0,
    });
    expect(clampAvatarPan({ x: 40, y: -20 }, 2, 400, 400)).toEqual({
      x: 40,
      y: -20,
    });
    expect(clampAvatarPan({ x: 900, y: -900 }, 2, 400, 400)).toEqual({
      x: 200,
      y: -200,
    });
    expect(clampAvatarPan({ x: 10, y: 10 }, 2, 0, 0)).toEqual({ x: 0, y: 0 });
  });
});
