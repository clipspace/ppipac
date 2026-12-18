import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, string>() }));
const api = vi.hoisted(() => ({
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

beforeEach(() => {
  store.data.clear();
  api.updatePreferences.mockClear();
  queryClient.setQueryData.mockClear();
  vi.resetModules();
});

describe("Gen Z mode server sync", () => {
  it("pushes the Settings toggle to the synced preference", async () => {
    const { setGenZMode } = await import("./gen-z");
    await setGenZMode(true);
    expect(api.updatePreferences).toHaveBeenCalledWith({
      "messaging.gen_z_mode": true,
    });
    expect(queryClient.setQueryData).toHaveBeenCalledWith(
      ["preferences"],
      { "messaging.gen_z_mode": true },
    );
    await setGenZMode(false);
    expect(api.updatePreferences).toHaveBeenLastCalledWith({
      "messaging.gen_z_mode": false,
    });
  });

  it("pushes the first-login answer too", async () => {
    const { answerGenZPrompt } = await import("./gen-z");
    await answerGenZPrompt(true);
    expect(api.updatePreferences).toHaveBeenCalledWith({
      "messaging.gen_z_mode": true,
    });
  });

  it("keeps local mode working when the server save fails", async () => {
    api.updatePreferences.mockRejectedValueOnce(new Error("offline"));
    const { setGenZMode, useGenZMode } = await import("./gen-z");
    await setGenZMode(true);
    expect(store.data.get("ppipac.genZMode.v1")).toContain('"enabled":true');
    expect(typeof useGenZMode).toBe("function");
  });
});
