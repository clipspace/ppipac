//Co-created by ai DeepSeek V4.1 Flash 1214
import { describe, expect, it } from "vitest";
import { ApiError } from "@ppipac/client-core";

import {
  backupFinished,
  driveCallbackToast,
  driveErrorCode,
  driveErrorKey,
  driveErrorKeyFor,
  formatDriveBackupSize,
  formatDriveBackupTime,
  isAbortError,
  isDriveLockedError,
  isDriveNotConnectedError,
  isReconnectCode,
  isSafeDriveAuthUrl,
  normalizeDriveBackupList,
  normalizeDriveBackupStatus,
  parseDriveCallbackParams,
  parseDriveCallbackQuery,
  parseRetentionKeep,
  stepRetentionKeep,
} from "./drive-backup";

const NOW = new Date("2026-12-24T12:00:00.000Z");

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

describe("OAuth callback helpers", () => {
  it("parses connected and error callbacks from router params", () => {
    expect(parseDriveCallbackParams({ drive: "connected" })).toEqual({
      result: "connected",
      reason: null,
    });
    expect(
      parseDriveCallbackParams({
        drive: "error",
        reason: ["oauth_denied"],
      }),
    ).toEqual({ result: "error", reason: "oauth_denied" });
    expect(parseDriveCallbackParams({ drive: "error" })).toEqual({
      result: "error",
      reason: "unknown",
    });
    expect(
      parseDriveCallbackParams({ drive: "error", reason: "weird" }),
    ).toEqual({ result: "error", reason: "unknown" });
    expect(parseDriveCallbackParams({ drive: "other" })).toBeNull();
    expect(parseDriveCallbackParams(null)).toBeNull();
  });

  it("parses connected and error callbacks from query strings", () => {
    expect(parseDriveCallbackQuery("?drive=connected&tab=1")).toEqual({
      result: "connected",
      reason: null,
    });
    expect(parseDriveCallbackQuery("drive=error&reason=oauth_denied")).toEqual({
      result: "error",
      reason: "oauth_denied",
    });
    expect(parseDriveCallbackQuery("?drive=error")).toEqual({
      result: "error",
      reason: "unknown",
    });
    expect(parseDriveCallbackQuery("?foo=bar")).toBeNull();
    expect(parseDriveCallbackQuery("")).toBeNull();
  });

  it("maps callback outcomes to localized toast keys", () => {
    expect(driveCallbackToast({ result: "connected", reason: null })).toEqual({
      key: "settings.backupDrive.callback.connected",
      tone: "success",
    });
    expect(
      driveCallbackToast({ result: "error", reason: "oauth_denied" }),
    ).toEqual({
      key: "settings.backupDrive.callback.oauth_denied",
      tone: "error",
    });
    expect(
      driveCallbackToast({ result: "error", reason: "missing_code" }),
    ).toEqual({
      key: "settings.backupDrive.callback.missing_code",
      tone: "error",
    });
    expect(
      driveCallbackToast({ result: "error", reason: "oauth_failed" }),
    ).toEqual({
      key: "settings.backupDrive.callback.oauth_failed",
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
    for (const code of [
      "encrypted_required",
      "plain_mode",
      "plain_mode_unsupported",
      "storage_mode_unsupported",
    ]) {
      expect(driveErrorKey(code)).toBe(
        "settings.backupDrive.error.storageRequired",
      );
    }
    expect(driveErrorKey("reconnect_required")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("google_reconnect_required")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(driveErrorKey("invalid_grant")).toBe(
      "settings.backupDrive.error.reconnect",
    );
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
    expect(driveErrorKey("archive_failed")).toBe(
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
    expect(
      driveErrorKeyFor(new ApiError(503, "drive_not_configured", "off")),
    ).toBe("settings.backupDrive.error.notConfigured");
    expect(driveErrorKeyFor(new Error("nope"))).toBe(
      "settings.backupDrive.error.generic",
    );
  });

  it("recognizes reconnect, locked, disconnected and abort errors", () => {
    expect(isReconnectCode("reconnect_required")).toBe(true);
    expect(isReconnectCode("google_reconnect_required")).toBe(true);
    expect(isReconnectCode("invalid_grant")).toBe(true);
    expect(isReconnectCode("drive_auth_failed")).toBe(true);
    expect(isReconnectCode("drive_upload_failed")).toBe(false);
    expect(isReconnectCode(null)).toBe(false);

    expect(isDriveLockedError(new ApiError(423, "locked", "locked"))).toBe(true);
    expect(isDriveLockedError(new ApiError(423, "vault_locked", "x"))).toBe(
      true,
    );
    expect(
      isDriveNotConnectedError(
        new ApiError(409, "drive_not_connected", "not connected"),
      ),
    ).toBe(true);
    expect(isAbortError(new ApiError(0, "aborted", "aborted"))).toBe(true);
    expect(isAbortError(new Error("nope"))).toBe(false);
  });

  it("only accepts Google HTTPS OAuth URLs", () => {
    expect(
      isSafeDriveAuthUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=x",
      ),
    ).toBe(true);
    expect(isSafeDriveAuthUrl("https://oauth2.google.com/auth")).toBe(true);
    expect(
      isSafeDriveAuthUrl("http://accounts.google.com/o/oauth2/v2/auth"),
    ).toBe(false);
    expect(isSafeDriveAuthUrl("https://evil.example/auth")).toBe(false);
    expect(isSafeDriveAuthUrl("https://evilgoogle.com/auth")).toBe(false);
    expect(isSafeDriveAuthUrl("https://user@accounts.google.com/auth")).toBe(
      false,
    );
    expect(
      isSafeDriveAuthUrl("https://user:pass@accounts.google.com/auth"),
    ).toBe(false);
    expect(isSafeDriveAuthUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeDriveAuthUrl("not a url")).toBe(false);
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
    expect(formatDriveBackupTime(undefined, NOW, "en")).toBeNull();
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

  it("validates and steps retention counts against the server 1..100 range", () => {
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

    expect(stepRetentionKeep(10, 1)).toBe(11);
    expect(stepRetentionKeep(10, -1)).toBe(9);
    expect(stepRetentionKeep(1, -1)).toBe(1);
    expect(stepRetentionKeep(100, 1)).toBe(100);
    expect(stepRetentionKeep(Number.NaN, 1)).toBe(11);
    expect(stepRetentionKeep(10, 0)).toBe(10);
  });
});

describe("Drive status and list normalization", () => {
  it("keeps a complete status reply intact", () => {
    expect(normalizeDriveBackupStatus(STATUS_FIXTURE)).toEqual(STATUS_FIXTURE);
  });

  it("fills missing fields with contract defaults and sanitizes bad values", () => {
    expect(normalizeDriveBackupStatus({})).toEqual({
      configured: false,
      connected: false,
      google_email: null,
      folder_id: null,
      last_backup_at: null,
      last_attempt_at: null,
      last_error_code: null,
      backup_count: 0,
      last_backup_size: null,
      auto_enabled: true,
      include_media: false,
      retention_keep: 10,
      dirty: false,
    });
    expect(
      normalizeDriveBackupStatus({
        configured: true,
        connected: true,
        backup_count: -4,
        last_backup_size: -1,
        retention_keep: "20",
        auto_enabled: false,
        include_media: true,
        dirty: true,
        last_error_code: "  drive_upload_failed  ",
      }),
    ).toMatchObject({
      configured: true,
      connected: true,
      backup_count: 0,
      last_backup_size: null,
      retention_keep: 20,
      auto_enabled: false,
      include_media: true,
      dirty: true,
      last_error_code: "drive_upload_failed",
    });
    expect(
      normalizeDriveBackupStatus({
        retention_keep: 500,
        last_backup_size: 0,
      }),
    ).toMatchObject({ retention_keep: 10, last_backup_size: 0 });
  });

  it("rejects non-object status replies", () => {
    expect(normalizeDriveBackupStatus(null)).toBeNull();
    expect(normalizeDriveBackupStatus(undefined)).toBeNull();
    expect(normalizeDriveBackupStatus([])).toBeNull();
    expect(normalizeDriveBackupStatus("nope")).toBeNull();
  });

  it("normalizes backup lists and drops invalid entries", () => {
    expect(
      normalizeDriveBackupList({
        backups: [
          {
            id: "file-1",
            name: "ppipac-vault-1.ppbak",
            size: 1536,
            sha256: "abc",
            created_at: "2026-12-24T11:55:00.000Z",
          },
          { id: "", name: "broken", size: 1 },
          { id: "file-2", name: "ppipac-vault-2.ppbak", size: -5 },
          "nope",
        ],
      }),
    ).toEqual({
      backups: [
        {
          id: "file-1",
          name: "ppipac-vault-1.ppbak",
          size: 1536,
          sha256: "abc",
          created_at: "2026-12-24T11:55:00.000Z",
        },
        {
          id: "file-2",
          name: "ppipac-vault-2.ppbak",
          size: 0,
          sha256: null,
          created_at: "",
        },
      ],
    });
    expect(normalizeDriveBackupList({})).toBeNull();
    expect(normalizeDriveBackupList({ backups: "nope" })).toBeNull();
    expect(normalizeDriveBackupList(null)).toBeNull();
  });

  it("detects a finished manual backup by a new last_backup_at", () => {
    const previous = normalizeDriveBackupStatus(STATUS_FIXTURE);
    expect(previous).not.toBeNull();
    if (!previous) return;
    expect(backupFinished(previous, { ...previous })).toBe(false);
    expect(
      backupFinished(previous, {
        ...previous,
        last_backup_at: "2026-12-24T12:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      backupFinished(previous, {
        ...previous,
        last_backup_at: null,
      }),
    ).toBe(false);
  });
});
