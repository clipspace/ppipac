import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, string>() }));

vi.mock("./settings", () => ({
  kvStore: {
    getItem: async (key: string) => store.data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.data.set(key, value);
    },
  },
}));

beforeEach(() => {
  store.data.clear();
  vi.resetModules();
});

describe("Gen Z mode persistence", () => {
  it("defaults off until a stored record says otherwise", async () => {
    const { ensureGenZLoaded } = await import("./gen-z");
    await ensureGenZLoaded();
    expect(store.data.size).toBe(0);
  });

  it("persists an answered prompt in one record and never asks again", async () => {
    const { answerGenZPrompt } = await import("./gen-z");
    await answerGenZPrompt(true);
    expect(JSON.parse(store.data.get("ppipac.genZMode.v1") ?? "{}")).toEqual({
      enabled: true,
      asked: true,
      singleEmojiMemes: true,
    });

    vi.resetModules();
    const fresh = await import("./gen-z-mode");
    expect(
      fresh.shouldAskGenZ(
        fresh.parseGenZState(
          JSON.parse(store.data.get("ppipac.genZMode.v1") ?? "null"),
        ),
      ),
    ).toBe(false);
  });

  it("reads a stored record back and toggles it without clearing asked", async () => {
    store.data.set(
      "ppipac.genZMode.v1",
      JSON.stringify({ enabled: true, asked: true }),
    );
    const { ensureGenZLoaded, setGenZMode } = await import("./gen-z");
    await ensureGenZLoaded();
    await setGenZMode(false);
    expect(JSON.parse(store.data.get("ppipac.genZMode.v1") ?? "{}")).toEqual({
      enabled: false,
      asked: true,
      singleEmojiMemes: true,
    });
  });

  it("persists the single-emoji meme toggle in the same record", async () => {
    const { setGenZEmojiMemes, setGenZMode, ensureGenZLoaded } = await import(
      "./gen-z"
    );
    await setGenZMode(true);
    await setGenZEmojiMemes(false);
    await ensureGenZLoaded();
    expect(JSON.parse(store.data.get("ppipac.genZMode.v1") ?? "{}")).toEqual({
      enabled: true,
      asked: false,
      singleEmojiMemes: false,
    });
  });
});
