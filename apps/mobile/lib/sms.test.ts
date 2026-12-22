import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-sqlite/kv-store", () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock("./api", () => ({
  api: {},
  getApiBaseUrl: () => "https://ppipac.test",
  describeError: (error: unknown) => String(error),
}));

import {
  missingSmsPermissions,
  shouldSyncSms,
  smsHistorySince,
  smsPhoneToE164,
  teardownSms,
} from "./sms";

describe("SMS permissions", () => {
  it("requires send, receive and read", () => {
    expect(
      missingSmsPermissions({ send: true, receive: true, read: true }),
    ).toEqual([]);
    expect(
      missingSmsPermissions({ send: false, receive: true, read: false }),
    ).toEqual(["send", "read"]);
  });

  it("treats an unknown permission state as everything missing", () => {
    expect(missingSmsPermissions(null)).toEqual(["send", "receive", "read"]);
  });
});

describe("SMS phone numbers", () => {
  it("adds the picked country code", () => {
    expect(smsPhoneToE164("792 311 999", "CZ")).toBe("+420792311999");
    expect(smsPhoneToE164("555 010 9999", "US")).toBe("+15550109999");
  });

  it("trusts an explicit country code", () => {
    expect(smsPhoneToE164("+420 792 311 999", "US")).toBe("+420792311999");
    expect(smsPhoneToE164("00420792311999", "CZ")).toBe("+420792311999");
  });

  it("rejects a number that is too short or has no country code", () => {
    expect(smsPhoneToE164("", "CZ")).toBeNull();
    expect(smsPhoneToE164("123", "CZ")).toBeNull();
  });
});

describe("SMS teardown", () => {
  it("revokes before wiping, and still wipes when the network fails", async () => {
    const order: string[] = [];
    const result = await teardownSms({
      revoke: async () => {
        order.push("revoke");
        throw new Error("offline");
      },
      clearNative: async () => {
        order.push("native");
      },
      clearLocal: async () => {
        order.push("local");
      },
    });
    expect(order).toEqual(["revoke", "native", "local"]);
    expect(result.revoked).toBe(false);
    expect(result.error).toBeInstanceOf(Error);
  });

  it("reports a successful revoke", async () => {
    const result = await teardownSms({
      revoke: async () => true,
      clearNative: async () => undefined,
      clearLocal: async () => undefined,
    });
    expect(result).toEqual({ revoked: true });
  });
});

describe("SMS sync throttle", () => {
  it("syncs on the first call and then once per window", () => {
    expect(shouldSyncSms(0, 1_000_000)).toBe(true);
    expect(shouldSyncSms(1_000_000, 1_000_000 + 29_000)).toBe(false);
    expect(shouldSyncSms(1_000_000, 1_000_000 + 30_000)).toBe(true);
  });

  it("keeps an overlap when computing the history cursor", () => {
    const now = 10 * 60 * 60_000;
    expect(smsHistorySince(null, now)).toBeNull();
    expect(smsHistorySince("not-a-number", now)).toBeNull();
    expect(smsHistorySince(String(now), now)).toBe(now - 15 * 60_000);
    // A clock that moved backwards never returns a negative cursor.
    expect(smsHistorySince(String(now + 60 * 60_000), now)).toBe(
      now - 15 * 60_000,
    );
  });
});
