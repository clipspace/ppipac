//Co-created by ai DeepSeek V4.1 Flash 1214
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  const store = new Map<string, string>();
  const kv = {
    getItem: vi.fn(async (key: string) => {
      await Promise.resolve();
      return store.get(key) ?? null;
    }),
    setItem: vi.fn(async (key: string, value: string) => {
      await Promise.resolve();
      store.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      await Promise.resolve();
      store.delete(key);
    }),
    clear: () => {
      store.clear();
      kv.getItem.mockClear();
      kv.setItem.mockClear();
      kv.removeItem.mockClear();
    },
  };
  return { store, kv };
});

vi.mock("./kv", () => ({ kv: hoisted.kv }));

import {
  driveCallbackRoute,
  isSettingsCallbackPath,
  parsePendingDriveCallback,
  rememberPendingDriveCallback,
  serializeDriveCallback,
  shouldRememberDriveCallback,
  takePendingDriveCallback,
} from "./drive-callback-pending";

beforeEach(() => {
  hoisted.kv.clear();
});

describe("Drive callback pending helpers", () => {
  it("round-trips callback outcomes through a query string", () => {
    expect(
      parsePendingDriveCallback(
        serializeDriveCallback({ result: "connected", reason: null }),
      ),
    ).toEqual({ result: "connected", reason: null });
    expect(
      parsePendingDriveCallback(
        serializeDriveCallback({ result: "error", reason: "oauth_denied" }),
      ),
    ).toEqual({ result: "error", reason: "oauth_denied" });
    expect(
      parsePendingDriveCallback(
        serializeDriveCallback({ result: "error", reason: "unknown" }),
      ),
    ).toEqual({ result: "error", reason: "unknown" });
    expect(parsePendingDriveCallback("")).toBeNull();
    expect(parsePendingDriveCallback(null)).toBeNull();
    expect(parsePendingDriveCallback("foo=bar")).toBeNull();
  });

  it("recognizes settings routes with or without route groups", () => {
    expect(isSettingsCallbackPath("/settings")).toBe(true);
    expect(isSettingsCallbackPath("/(app)/settings")).toBe(true);
    expect(isSettingsCallbackPath("/(app)/settings/backup?drive=connected")).toBe(
      true,
    );
    expect(isSettingsCallbackPath("/settings-old")).toBe(false);
    expect(isSettingsCallbackPath("/(app)/chats")).toBe(false);
    expect(isSettingsCallbackPath("")).toBe(false);
  });

  it("only remembers callbacks while locked on a settings route", () => {
    const outcome = { result: "connected", reason: null } as const;
    expect(
      shouldRememberDriveCallback("locked", "/(app)/settings", outcome),
    ).toBe(true);
    expect(
      shouldRememberDriveCallback(
        "locked",
        "/(app)/settings/backup",
        outcome,
      ),
    ).toBe(true);
    expect(
      shouldRememberDriveCallback("unlocked", "/(app)/settings", outcome),
    ).toBe(false);
    expect(
      shouldRememberDriveCallback("signed_out", "/(app)/settings", outcome),
    ).toBe(false);
    expect(
      shouldRememberDriveCallback("locked", "/(app)/chats", outcome),
    ).toBe(false);
    expect(
      shouldRememberDriveCallback("locked", "/(app)/settings", null),
    ).toBe(false);
  });

  it("builds the Backup section route with callback params", () => {
    expect(
      driveCallbackRoute({ result: "connected", reason: null }),
    ).toEqual({
      pathname: "/(app)/settings/[section]",
      params: { section: "backup", drive: "connected" },
    });
    expect(
      driveCallbackRoute({
        result: "error",
        reason: "no_refresh_token",
      }),
    ).toEqual({
      pathname: "/(app)/settings/[section]",
      params: {
        section: "backup",
        drive: "error",
        reason: "no_refresh_token",
      },
    });
  });

  it("persists one pending callback and consumes it once", async () => {
    const remembered = rememberPendingDriveCallback({
      result: "error",
      reason: "oauth_denied",
    });
    const taken = takePendingDriveCallback();
    await expect(remembered).resolves.toBeUndefined();
    await expect(taken).resolves.toEqual({
      result: "error",
      reason: "oauth_denied",
    });
    await expect(takePendingDriveCallback()).resolves.toBeNull();
  });

  it("drops a corrupt stored payload after reading it", async () => {
    await hoisted.kv.setItem("ppipac.drive.callback.pending", "foo=bar");
    await expect(takePendingDriveCallback()).resolves.toBeNull();
    expect(hoisted.kv.getItem).toHaveBeenCalled();
    expect(hoisted.kv.removeItem).toHaveBeenCalled();
  });
});
