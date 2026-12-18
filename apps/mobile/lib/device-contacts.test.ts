import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

vi.mock("./kv", () => ({
  kv: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
  },
}));

// Simulate an old APK on the 0.6.0 runtime without the ExpoContacts native
// module: requiring expo-contacts throws at module evaluation.
vi.mock("expo-contacts/legacy", () => {
  throw new Error("ExpoContacts native module is not available");
});

describe("device contacts without the native module", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("resolves to an empty list instead of throwing", async () => {
    const contacts = await import("./device-contacts");

    await expect(contacts.loadDeviceContacts()).resolves.toEqual([]);
    expect(contacts.cachedDeviceContacts()).toEqual([]);
    expect(contacts.suggestFor("anna")).toEqual([]);
    expect(contacts.lookupByPhone("+420777123456")).toBeUndefined();
  });

  it("stays unavailable on later loads and refreshes", async () => {
    const contacts = await import("./device-contacts");

    await expect(contacts.loadDeviceContacts()).resolves.toEqual([]);
    await expect(contacts.loadDeviceContacts()).resolves.toEqual([]);
    await expect(contacts.refresh()).resolves.toEqual([]);
  });
});
