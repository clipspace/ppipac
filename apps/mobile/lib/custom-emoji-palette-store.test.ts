import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, string>() }));
const api = vi.hoisted(() => ({
  getPreferences: vi.fn(async () => ({}) as Record<string, unknown>),
  updatePreferences: vi.fn(async (patch: Record<string, unknown>) => ({
    ...patch,
  })),
}));
const queryClient = vi.hoisted(() => ({ setQueryData: vi.fn() }));

vi.mock("./settings", () => ({
  kvStore: {
    getItem: async (key: string) => store.data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.data.set(key, value);
    },
  },
}));
vi.mock("./api", () => ({ api }));
vi.mock("./query", () => ({
  queryClient,
  queryKeys: { preferences: ["preferences"] },
}));

const STORE_KEY = "ppipac.customEmojiPalette.v1";
const PREF_KEY = "messaging.custom_emoji_palette";

beforeEach(() => {
  store.data.clear();
  api.getPreferences.mockReset().mockResolvedValue({});
  api.updatePreferences
    .mockReset()
    .mockImplementation(async (patch: Record<string, unknown>) => ({
      ...patch,
    }));
  queryClient.setQueryData.mockClear();
  vi.resetModules();
});

describe("custom emoji palette store", () => {
  it("starts empty and reads a stored local palette", async () => {
    const local = {
      enabled: true,
      quick: ["🔥", "❤"],
      emojis: ["💀", "😀"],
    };
    store.data.set(STORE_KEY, JSON.stringify(local));
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: true,
      quick: ["🔥", "❤️"],
      emojis: ["💀", "😀"],
    });
  });

  it("pushes a local palette to the server when the server differs", async () => {
    const local = {
      enabled: true,
      quick: ["🔥"],
      emojis: ["💀"],
    };
    store.data.set(STORE_KEY, JSON.stringify(local));
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: "" });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(api.updatePreferences).toHaveBeenCalledWith({
      "messaging.custom_emoji_palette":
        '{"enabled":true,"quick":["🔥"],"emojis":["💀"]}',
    });
    expect(queryClient.setQueryData).toHaveBeenCalledWith(
      ["preferences"],
      {
        "messaging.custom_emoji_palette":
          '{"enabled":true,"quick":["🔥"],"emojis":["💀"]}',
      },
    );
  });

  it("does not push when the server already matches the local palette", async () => {
    const wire = '{"emojis":["💀"],"enabled":true,"quick":["🔥"]}';
    store.data.set(STORE_KEY, wire);
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: true,
      quick: ["🔥"],
      emojis: ["💀"],
    });
    expect(api.updatePreferences).not.toHaveBeenCalled();
  });

  it("adopts a valid server palette when there is no local one", async () => {
    const wire = '{"enabled":true,"quick":["❤️"],"emojis":["💀","🔥"]}';
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: true,
      quick: ["❤️"],
      emojis: ["💀", "🔥"],
    });
    expect(JSON.parse(store.data.get(STORE_KEY) ?? "null")).toEqual({
      enabled: true,
      quick: ["❤️"],
      emojis: ["💀", "🔥"],
    });
    expect(api.updatePreferences).not.toHaveBeenCalled();
  });

  it("recovers from a corrupt local record", async () => {
    store.data.set(STORE_KEY, "{broken");
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
  });

  it("resets a corrupt non-empty server value to the empty default", async () => {
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: "not-json" });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(api.updatePreferences).toHaveBeenCalledWith({
      "messaging.custom_emoji_palette": "",
    });
  });

  it("saves normalized palettes locally and pushes compact JSON", async () => {
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    await mod.saveCustomEmojiPalette({
      enabled: false,
      quick: ["❤", "❤️", "unknown"],
      emojis: ["🔥", "🔥", "😀"],
    });
    const wire = '{"enabled":false,"quick":["❤️"],"emojis":["🔥","😀"]}';
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: ["❤️"],
      emojis: ["🔥", "😀"],
    });
    expect(JSON.parse(store.data.get(STORE_KEY) ?? "null")).toEqual({
      enabled: false,
      quick: ["❤️"],
      emojis: ["🔥", "😀"],
    });
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      [PREF_KEY]: wire,
    });
    expect(queryClient.setQueryData).toHaveBeenLastCalledWith(
      ["preferences"],
      { [PREF_KEY]: wire },
    );
  });

  it("clears locally and pushes the empty string", async () => {
    store.data.set(
      STORE_KEY,
      JSON.stringify({ enabled: true, quick: ["🔥"], emojis: ["💀"] }),
    );
    const wire = '{"enabled":true,"quick":["🔥"],"emojis":["💀"]}';
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    await mod.clearCustomEmojiPalette();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      "messaging.custom_emoji_palette": "",
    });
  });

  it("keeps a deleted palette deleted on the next launch when the push failed", async () => {
    const wire = '{"enabled":true,"quick":["🔥"],"emojis":["💀"]}';
    store.data.set(STORE_KEY, wire);
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    api.updatePreferences.mockRejectedValueOnce(new Error("offline"));
    await mod.clearCustomEmojiPalette();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });

    // The server still has the old palette; a fresh launch must not adopt it.
    vi.resetModules();
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const fresh = await import("./custom-emoji-palette-store");
    await fresh.ensureCustomEmojiPaletteLoaded();
    expect(fresh.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      "messaging.custom_emoji_palette": "",
    });
  });

  it("toggles enabled without losing the chosen emojis", async () => {
    const saved = { enabled: true, quick: ["🔥"], emojis: ["💀"] };
    const wire = JSON.stringify(saved);
    store.data.set(STORE_KEY, wire);
    api.getPreferences.mockResolvedValue({ [PREF_KEY]: wire });
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    await mod.setCustomEmojiPaletteEnabled(false);
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: ["🔥"],
      emojis: ["💀"],
    });
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      [PREF_KEY]:
        '{"enabled":false,"quick":["🔥"],"emojis":["💀"]}',
    });
    await mod.setCustomEmojiPaletteEnabled(true);
    expect(mod.getCustomEmojiPalette().enabled).toBe(true);
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      [PREF_KEY]: wire,
    });
  });

  it("ignores an empty-palette enabled toggle", async () => {
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    const callsBefore = api.updatePreferences.mock.calls.length;
    await mod.setCustomEmojiPaletteEnabled(true);
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(api.updatePreferences).toHaveBeenCalledTimes(callsBefore);
  });

  it("keeps the local palette when the server save fails and retries later", async () => {
    const mod = await import("./custom-emoji-palette-store");
    await mod.ensureCustomEmojiPaletteLoaded();
    api.updatePreferences.mockRejectedValueOnce(new Error("offline"));
    await expect(
      mod.saveCustomEmojiPalette({
        enabled: true,
        quick: ["🔥"],
        emojis: ["💀"],
      }),
    ).resolves.toBeUndefined();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: true,
      quick: ["🔥"],
      emojis: ["💀"],
    });
    expect(JSON.parse(store.data.get(STORE_KEY) ?? "null")).toEqual({
      enabled: true,
      quick: ["🔥"],
      emojis: ["💀"],
    });
    // The next toggle retries the push with the latest palette.
    await mod.setCustomEmojiPaletteEnabled(false);
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      [PREF_KEY]:
        '{"enabled":false,"quick":["🔥"],"emojis":["💀"]}',
    });
  });

  it("does not let a late server reply overwrite a local save", async () => {
    let resolveServer: (value: Record<string, unknown>) => void = () => {};
    api.getPreferences.mockImplementation(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          resolveServer = resolve;
        }),
    );
    const mod = await import("./custom-emoji-palette-store");
    // Local kv read completes and the server fetch is still in flight.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await mod.saveCustomEmojiPalette({
      enabled: true,
      quick: ["🔥"],
      emojis: [],
    });
    resolveServer({
      [PREF_KEY]: '{"enabled":true,"quick":["💀"],"emojis":[]}',
    });
    await mod.ensureCustomEmojiPaletteLoaded();
    expect(mod.getCustomEmojiPalette()).toEqual({
      enabled: true,
      quick: ["🔥"],
      emojis: [],
    });
  });
});
