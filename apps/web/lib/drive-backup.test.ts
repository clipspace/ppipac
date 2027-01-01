import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError, configureApi, setApiToken } from "@/lib/api";
import {
  cleanDriveCallbackUrl,
  driveCallbackToast,
  driveErrorCode,
  driveErrorKey,
  driveErrorKeyFor,
  driveBackupStatusPhase,
  formatDriveBackupSize,
  formatDriveBackupTime,
  isSafeDriveAuthUrl,
  isReconnectCode,
  parseDriveCallbackQuery,
  parseRetentionKeep,
} from "@/lib/drive-backup";

const NOW = new Date("2026-12-24T12:00:00.000Z");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  configureApi({
    getToken: () => null,
    onUnauthorized: null,
    onLocked: null,
  });
  setApiToken(null);
  vi.unstubAllGlobals();
});

const STATUS_FIXTURE = {
  configured: true,
  connected: true,
  google_email: "user@example.com",
  folder_id: "folder-1",
  last_backup_at: "2026-12-24T11:55:00.000Z",
  last_attempt_at: "2026-12-24T11:55:00.000Z",
  last_error_code: null,
  backup_count: 2,
  last_backup_size: 1536,
  auto_enabled: true,
  include_media: false,
  retention_keep: 10,
  dirty: false,
};

describe("OAuth callback query helpers", () => {
  it("parses connected and error callbacks", () => {
    expect(parseDriveCallbackQuery("?drive=connected&tab=1")).toEqual({
      result: "connected",
      reason: null,
    });
    expect(
      parseDriveCallbackQuery("drive=error&reason=oauth_denied"),
    ).toEqual({ result: "error", reason: "oauth_denied" });
    expect(parseDriveCallbackQuery("?drive=error")).toEqual({
      result: "error",
      reason: "unknown",
    });
    expect(parseDriveCallbackQuery("?drive=error&reason=weird")).toEqual({
      result: "error",
      reason: "unknown",
    });
    expect(parseDriveCallbackQuery("?foo=bar")).toBeNull();
    expect(parseDriveCallbackQuery("")).toBeNull();
  });

  it("cleans only the drive callback params", () => {
    expect(
      cleanDriveCallbackUrl(
        "/app/settings",
        "?drive=error&tab=2&reason=oauth_denied",
        "#top",
      ),
    ).toBe("/app/settings?tab=2#top");
    expect(cleanDriveCallbackUrl("/app/settings", "?drive=connected")).toBe(
      "/app/settings",
    );
    expect(cleanDriveCallbackUrl("", "?drive=connected")).toBe("/");
  });

  it("maps callback outcomes to localized toast keys", () => {
    expect(driveCallbackToast({ result: "connected", reason: null })).toEqual({
      key: "settings.backupDrive.callback.connected",
      tone: "success",
    });
    expect(driveCallbackToast({ result: "error", reason: "oauth_denied" })).toEqual({
      key: "settings.backupDrive.callback.oauth_denied",
      tone: "error",
    });
    expect(
      driveCallbackToast({ result: "error", reason: "no_refresh_token" }),
    ).toEqual({
      key: "settings.backupDrive.callback.no_refresh_token",
      tone: "error",
    });
    expect(driveCallbackToast({ result: "error", reason: "unknown" })).toEqual({
      key: "settings.backupDrive.callback.error",
      tone: "error",
    });
  });
});

describe("Drive error mappings", () => {
  it("maps stable server error codes to localized keys", () => {
    expect(driveErrorKey("drive_not_configured")).toBe(
      "settings.backupDrive.error.notConfigured",
    );
    expect(driveErrorKey("plain_mode_unsupported")).toBe(
      "auth.encryptedRequired",
    );
    expect(driveErrorKey("encrypted_required")).toBe("auth.encryptedRequired");
    expect(driveErrorKey("reconnect_required")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("google_reconnect_required")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("invalid_grant")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(isReconnectCode("invalid_grant")).toBe(true);
    expect(isReconnectCode("INVALID_GRANT")).toBe(true);
    expect(isReconnectCode("drive_rate_limited")).toBe(false);
    expect(driveErrorKey("drive_auth_failed")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("locked")).toBe("settings.backupDrive.error.locked");
    expect(driveErrorKey("vault_locked")).toBe(
      "settings.backupDrive.error.locked",
    );
    expect(driveErrorKey("drive_not_connected")).toBe(
      "settings.backupDrive.error.notConnected",
    );
    expect(driveErrorKey("drive_unavailable")).toBe(
      "settings.backupDrive.error.unavailable",
    );
    expect(driveErrorKey("drive_rate_limited")).toBe(
      "settings.backupDrive.error.rateLimited",
    );
    expect(driveErrorKey("drive_upload_failed")).toBe(
      "settings.backupDrive.error.upload",
    );
    expect(driveErrorKey("drive_folder_failed")).toBe(
      "settings.backupDrive.error.folder",
    );
    expect(driveErrorKey("drive_list_failed")).toBe(
      "settings.backupDrive.error.list",
    );
    expect(driveErrorKey("drive_delete_failed")).toBe(
      "settings.backupDrive.error.delete",
    );
    expect(driveErrorKey("drive_malformed_response")).toBe(
      "settings.backupDrive.error.malformed",
    );
    expect(driveErrorKey("  RECONNECT_REQUIRED  ")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("something_else")).toBe(
      "settings.backupDrive.error.generic",
    );
    expect(driveErrorKey(null)).toBe("settings.backupDrive.error.generic");
  });

  it("extracts codes from ApiError and handles unknown failures", () => {
    const locked = new ApiError(423, "locked", "vault is locked");
    expect(driveErrorCode(locked)).toBe("locked");
    expect(driveErrorCode(new Error("nope"))).toBeNull();
    expect(driveErrorKeyFor(locked)).toBe("settings.backupDrive.error.locked");
    expect(
      driveErrorKeyFor(new ApiError(401, "unauthorized", "expired")),
    ).toBe("settings.backupDrive.error.session");
    expect(driveErrorKeyFor(new Error("nope"))).toBe(
      "settings.backupDrive.error.generic",
    );
  });

  it("only accepts Google HTTPS OAuth URLs", () => {
    expect(
      isSafeDriveAuthUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=x",
      ),
    ).toBe(true);
    expect(isSafeDriveAuthUrl("https://oauth2.google.com/auth")).toBe(true);
    expect(isSafeDriveAuthUrl("http://accounts.google.com/o/oauth2/v2/auth")).toBe(
      false,
    );
    expect(isSafeDriveAuthUrl("https://evil.example/auth")).toBe(false);
    expect(isSafeDriveAuthUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeDriveAuthUrl("not a url")).toBe(false);
    expect(
      isSafeDriveAuthUrl("https://www.google.com/url?q=https://evil.example"),
    ).toBe(false);
    expect(isSafeDriveAuthUrl("https://evil.google.com/o/oauth2/v2/auth")).toBe(
      false,
    );
    expect(
      isSafeDriveAuthUrl("https://accounts.google.com@evil.example/o/oauth2/v2/auth"),
    ).toBe(false);
    expect(
      isSafeDriveAuthUrl("https://accounts.google.com:8443/o/oauth2/v2/auth"),
    ).toBe(false);
    expect(isSafeDriveAuthUrl("https://accounts.google.com/evil")).toBe(false);
  });
});

describe("Drive backup status phases", () => {
  const connected = {
    configured: true,
    connected: true,
    disconnecting: false,
    last_error_code: null,
  };

  it("classifies off, disconnected and disconnecting cards", () => {
    expect(driveBackupStatusPhase(null)).toBe("off");
    expect(driveBackupStatusPhase({ ...connected, configured: false })).toBe(
      "off",
    );
    expect(driveBackupStatusPhase({ ...connected, connected: false })).toBe(
      "disconnected",
    );
    expect(
      driveBackupStatusPhase({
        ...connected,
        connected: false,
        disconnecting: true,
      }),
    ).toBe("disconnecting");
    expect(
      driveBackupStatusPhase({ ...connected, disconnecting: true }),
    ).toBe("disconnecting");
  });

  it("separates a healthy connection from one that needs attention", () => {
    expect(driveBackupStatusPhase(connected)).toBe("connected");
    expect(
      driveBackupStatusPhase({
        ...connected,
        last_error_code: "drive_rate_limited",
      }),
    ).toBe("needs_attention");
    expect(
      driveBackupStatusPhase({
        ...connected,
        media: { reason: "access_revoked" },
      }),
    ).toBe("needs_attention");
    expect(
      driveBackupStatusPhase({
        ...connected,
        media: { reason: "rate_limited" },
      }),
    ).toBe("connected");
  });
});

describe("Drive formatting helpers", () => {
  it("formats recent backups relatively and old ones as local dates", () => {
    expect(
      formatDriveBackupTime("2026-12-24T11:55:00.000Z", NOW, "en"),
    ).toBe("5 minutes ago");
    expect(
      formatDriveBackupTime("2026-12-24T09:00:00.000Z", NOW, "en"),
    ).toBe("3 hours ago");
    expect(
      formatDriveBackupTime("2026-12-22T12:00:00.000Z", NOW, "en"),
    ).toBe("2 days ago");
    expect(
      formatDriveBackupTime("2026-12-24T11:59:50.000Z", NOW, "en"),
    ).toBe("now");
    const old = formatDriveBackupTime("2026-12-01T12:00:00.000Z", NOW, "en");
    expect(old).toContain("2026");
    expect(formatDriveBackupTime(null, NOW, "en")).toBeNull();
    expect(formatDriveBackupTime("garbage", NOW, "en")).toBeNull();
  });

  it("formats backup sizes and rejects invalid values", () => {
    expect(formatDriveBackupSize(0)).toBe("0 B");
    expect(formatDriveBackupSize(1536)).toBe("1.5 KB");
    expect(formatDriveBackupSize(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatDriveBackupSize(null)).toBeNull();
    expect(formatDriveBackupSize(undefined)).toBeNull();
    expect(formatDriveBackupSize(-1)).toBeNull();
    expect(formatDriveBackupSize(Number.NaN)).toBeNull();
  });

  it("validates retention counts against the server 1..100 range", () => {
    expect(parseRetentionKeep("10")).toBe(10);
    expect(parseRetentionKeep(" 1 ")).toBe(1);
    expect(parseRetentionKeep("100")).toBe(100);
    expect(parseRetentionKeep(7)).toBe(7);
    expect(parseRetentionKeep("0")).toBeNull();
    expect(parseRetentionKeep("101")).toBeNull();
    expect(parseRetentionKeep("1.5")).toBeNull();
    expect(parseRetentionKeep("-3")).toBeNull();
    expect(parseRetentionKeep("abc")).toBeNull();
    expect(parseRetentionKeep("")).toBeNull();
    expect(parseRetentionKeep(0)).toBeNull();
    expect(parseRetentionKeep(101)).toBeNull();
  });
});

describe("Drive backup API wiring", () => {
  it("uses the documented endpoints, methods and bodies", async () => {
    setApiToken("test-token");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/backup/drive/status")) return json(STATUS_FIXTURE);
        if (url.endsWith("/backup/drive/connect")) {
          return json({ auth_url: "https://accounts.google.com/o/oauth2/v2/auth" });
        }
        if (url.endsWith("/backup/drive/disconnect")) return json(STATUS_FIXTURE);
        if (url.endsWith("/backup/drive/run")) {
          return json({ ...STATUS_FIXTURE, last_backup_at: "2026-12-24T12:00:00.000Z" }, 202);
        }
        if (url.endsWith("/backup/drive/backups")) {
          return json({
            backups: [
              {
                id: "file-1",
                name: "ppipac-backup-1.age",
                size: 1536,
                sha256: "abc",
                created_at: "2026-12-24T11:55:00.000Z",
              },
            ],
          });
        }
        if (url.endsWith("/backup/drive/settings") && method === "PATCH") {
          return json({ ...STATUS_FIXTURE, retention_keep: 20 });
        }
        return json({ error: { code: "not_found", message: "nope" } }, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.driveBackupStatus()).resolves.toMatchObject({
      connected: true,
      google_email: "user@example.com",
    });
    await expect(api.driveBackupConnect()).resolves.toEqual({
      auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
    });
    await api.driveBackupConnect("https://ppipac.example/app/settings?x=1");
    await expect(api.driveBackupDisconnect()).resolves.toMatchObject({
      connected: true,
    });
    await expect(api.driveBackupRun()).resolves.toMatchObject({
      last_backup_at: "2026-12-24T12:00:00.000Z",
    });
    await expect(api.driveBackupList()).resolves.toMatchObject({
      backups: [{ id: "file-1", name: "ppipac-backup-1.age" }],
    });
    await expect(
      api.driveBackupUpdateSettings({
        auto_enabled: false,
        include_media: true,
        retention_keep: 20,
      }),
    ).resolves.toMatchObject({ retention_keep: 20 });

    const calls = fetchMock.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    expect(calls.map(([url]) => url)).toEqual([
      "/api/v1/backup/drive/status",
      "/api/v1/backup/drive/connect",
      "/api/v1/backup/drive/connect",
      "/api/v1/backup/drive/disconnect",
      "/api/v1/backup/drive/run",
      "/api/v1/backup/drive/backups",
      "/api/v1/backup/drive/settings",
    ]);
    expect(JSON.parse(String(calls[1]?.[1].body))).toEqual({});
    expect(JSON.parse(String(calls[2]?.[1].body))).toEqual({
      return_to: "https://ppipac.example/app/settings?x=1",
    });
    expect(calls[3]?.[1].method).toBe("POST");
    expect(calls[4]?.[1].method).toBe("POST");
    expect(calls[6]?.[1].method).toBe("PATCH");
    expect(JSON.parse(String(calls[6]?.[1].body))).toEqual({
      auto_enabled: false,
      include_media: true,
      retention_keep: 20,
    });
  });

  it("surfaces the server error code from drive failures", async () => {
    setApiToken("test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: {
              code: "drive_not_configured",
              message: "Google Drive backups are not configured on this server",
            },
          },
          503,
        ),
      ),
    );
    const error = await api
      .driveBackupConnect()
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("drive_not_configured");
    expect(driveErrorCode(error)).toBe("drive_not_configured");
    expect(driveErrorKeyFor(error)).toBe(
      "settings.backupDrive.error.notConfigured",
    );
  });
});
