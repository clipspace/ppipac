import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite/kv-store", () => ({ default: {} }));

import { ApiError } from "@ppipac/client-core";

import { api, describeError, setApiBaseUrl, setApiToken } from "./api";
import { onlyOnDrive } from "./drive-offload";
import { translateCurrent } from "./i18n/locales";

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  // The client takes over `fetch` when it is created.
  setApiBaseUrl("http://server.test");
  setApiToken("token");
  return fetchMock;
}

afterEach(() => {
  setApiToken(null);
  vi.unstubAllGlobals();
});

const STATUS = {
  configured: true,
  connected: true,
  google_email: "a@example.test",
  auto_enabled: true,
  retention_keep: 7,
  last_backup_at: null,
  last_backup_size: null,
  last_attempt_at: null,
  last_error_code: null,
  backup_count: 0,
  dirty: false,
};

function sent(fetchMock: ReturnType<typeof answer>) {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return {
    path: new URL(url).pathname.replace(/^.*\/backup\/drive/, ""),
    body: init?.body ? JSON.parse(String(init.body)) : null,
  };
}

describe("requests for files that are only on Drive", () => {
  it("gives files up only when that was asked for", async () => {
    const fetchMock = answer(STATUS);
    await api.driveBackupDisconnect(true);
    expect(sent(fetchMock)).toEqual({
      path: "/disconnect",
      body: { remove_files: true },
    });
    await api.driveBackupDisconnect(false, true);
    expect(sent(fetchMock).body).toEqual({
      remove_files: false,
      discard_offloaded: true,
    });
  });

  it("brings files back, with or without disconnecting", async () => {
    const fetchMock = answer(STATUS);
    await api.driveFetchBack();
    expect(sent(fetchMock)).toEqual({
      path: "/offload/fetch-back",
      body: { disconnect: false, remove_files: false },
    });
    await api.driveFetchBack({ disconnect: true, removeFiles: true });
    expect(sent(fetchMock).body).toEqual({
      disconnect: true,
      remove_files: true,
    });
    await api.driveOffloadAction("fetch-back/cancel");
    expect(sent(fetchMock).path).toBe("/offload/fetch-back/cancel");
  });

  it("names another Google account only on request", async () => {
    const fetchMock = answer({ auth_url: "https://accounts.google.com/x" });
    await api.driveBackupConnect("ppipac://settings");
    expect(sent(fetchMock).body).toEqual({ return_to: "ppipac://settings" });
    await api.driveBackupConnect("ppipac://settings", true);
    expect(sent(fetchMock).body).toEqual({
      return_to: "ppipac://settings",
      allow_other_account: true,
    });
  });

  it("keeps the counts of a refused disconnect", async () => {
    answer(
      {
        error: {
          code: "files_only_on_drive",
          message: "x",
          details: { files: 3, bytes: 2048, lost_files: 0 },
        },
      },
      409,
    );
    const cause = await api.driveBackupDisconnect().catch((error) => error);
    expect(onlyOnDrive(cause, undefined)).toEqual({
      files: 3,
      bytes: 2048,
      lost: false,
    });
  });
});

describe("describeError", () => {
  it("names the file problem instead of a bridge problem", () => {
    expect(describeError(new ApiError(502, "media_damaged", "x"))).toBe(
      translateCurrent("settings.backupDrive.offload.file.damaged"),
    );
  });
});
