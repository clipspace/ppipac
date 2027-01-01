import { describe, expect, it } from "vitest";
import { ApiError } from "@ppipac/client-core";

import { en } from "./i18n/locales/en";
import { cs } from "./i18n/locales/cs";
import {
  emptyServerBackupStatus,
  exportErrorKeyFor,
  isServerBackupPendingError,
  isServerBackupUnsupportedError,
  normalizeDeleteServerBackupsResult,
  normalizeMoveServerBackupsResult,
  normalizeServerBackupStatus,
  serverBackupActionMode,
  serverBackupBlockReasonKey,
  serverBackupErrorKey,
  serverBackupErrorKeyFor,
  serverBackupFileSummary,
  type ServerBackupStatus,
} from "./server-backup";
import {
  requestServerBackupRefresh,
  resetServerBackupRefreshListeners,
  subscribeServerBackupRefresh,
} from "./server-backup-refresh";

const STATUS: ServerBackupStatus = {
  pending: true,
  files: [
    { name: "backup-1.json", size_bytes: 1024, modified_at: "2026-12-30T10:00:00Z" },
    { name: "backup-2.json", size_bytes: 2048, modified_at: null },
  ],
  total_bytes: 3072,
  drive_configured: true,
  drive_connected: true,
  can_move: true,
};

describe("server backup status parsing", () => {
  it("normalizes a complete reply and drops invalid files", () => {
    expect(
      normalizeServerBackupStatus({
        pending: true,
        files: [
          { name: "a", size_bytes: 100, modified_at: "2026-12-30T10:00:00Z" },
          { name: "", size_bytes: 5 },
          { name: "b", size_bytes: -3 },
          "bad",
        ],
        total_bytes: 123.9,
        drive_configured: true,
        drive_connected: false,
        can_move: false,
        vault_locked: true,
      }),
    ).toEqual({
      pending: true,
      files: [
        { name: "a", size_bytes: 100, modified_at: "2026-12-30T10:00:00Z" },
        { name: "b", size_bytes: 0, modified_at: null },
      ],
      total_bytes: 123,
      drive_configured: true,
      drive_connected: false,
      can_move: false,
      vault_locked: true,
    });
  });

  it("fills defaults for an older or partial reply and sums missing bytes", () => {
    expect(
      normalizeServerBackupStatus({
        pending: true,
        files: [{ name: "a", size_bytes: 10 }, { name: "b", size_bytes: 20 }],
      }),
    ).toEqual({
      pending: true,
      files: [
        { name: "a", size_bytes: 10, modified_at: null },
        { name: "b", size_bytes: 20, modified_at: null },
      ],
      total_bytes: 30,
      drive_configured: false,
      drive_connected: false,
      can_move: false,
    });
  });

  it("rejects non-object status replies", () => {
    expect(normalizeServerBackupStatus(null)).toBeNull();
    expect(normalizeServerBackupStatus([])).toBeNull();
    expect(normalizeServerBackupStatus("nope")).toBeNull();
  });

  it("normalizes move and delete results", () => {
    expect(
      normalizeMoveServerBackupsResult({
        moved_files: 2,
        bytes: 3072,
        drive_backup_id: "drive-1",
      }),
    ).toEqual({ moved_files: 2, bytes: 3072, drive_backup_id: "drive-1" });
    expect(
      normalizeMoveServerBackupsResult({ moved_files: -1, bytes: "x" }),
    ).toEqual({ moved_files: 0, bytes: 0 });
    expect(normalizeMoveServerBackupsResult(null)).toBeNull();
    expect(
      normalizeDeleteServerBackupsResult({ deleted_files: 3, bytes: 4096 }),
    ).toEqual({ deleted_files: 3, bytes: 4096 });
    expect(normalizeDeleteServerBackupsResult([])).toBeNull();
  });

  it("summarizes file count and bytes", () => {
    expect(serverBackupFileSummary(STATUS)).toEqual({ count: 2, bytes: 3072 });
    expect(serverBackupFileSummary({ files: [], total_bytes: -5 })).toEqual({
      count: 0,
      bytes: 0,
    });
  });
});

describe("legacy server status fallback", () => {
  it("treats 404 and 405 as an unsupported old server", () => {
    expect(
      isServerBackupUnsupportedError(new ApiError(404, "not_found", "gone")),
    ).toBe(true);
    expect(
      isServerBackupUnsupportedError(new ApiError(405, "method_not_allowed", "no")),
    ).toBe(true);
    expect(
      isServerBackupUnsupportedError(new ApiError(401, "unauthorized", "no")),
    ).toBe(false);
    expect(
      isServerBackupUnsupportedError(new ApiError(500, "invalid_response", "no")),
    ).toBe(false);
    expect(isServerBackupUnsupportedError(new Error("boom"))).toBe(false);
    expect(isServerBackupUnsupportedError(null)).toBe(false);
  });

  it("builds a clean no-pending status that hides the gate", () => {
    const status = emptyServerBackupStatus();
    expect(status).toEqual({
      pending: false,
      files: [],
      total_bytes: 0,
      drive_configured: false,
      drive_connected: false,
      can_move: false,
    });
    expect(serverBackupActionMode(status)).toBe("blocked");
    expect(serverBackupBlockReasonKey(status)).toBeNull();
  });
});

describe("server backup action decisions", () => {
  it("moves when Drive is connected and the server allows it", () => {
    expect(serverBackupActionMode(STATUS)).toBe("move");
    expect(serverBackupBlockReasonKey(STATUS)).toBeNull();
  });

  it("connects Drive first when Drive is configured but not connected", () => {
    const status = { ...STATUS, drive_connected: false, can_move: false };
    expect(serverBackupActionMode(status)).toBe("connect");
    expect(serverBackupBlockReasonKey(status)).toBe(
      "backup.server.error.driveNotConnected",
    );
  });

  it("prompts unlock when the vault is locked", () => {
    const status = { ...STATUS, vault_locked: true };
    expect(serverBackupActionMode(status)).toBe("unlock");
    expect(serverBackupBlockReasonKey(status)).toBe(
      "backup.server.error.vaultLocked",
    );
  });

  it("blocks moves for unconfigured Drive", () => {
    const unconfigured = { ...STATUS, drive_configured: false };
    expect(serverBackupActionMode(unconfigured)).toBe("blocked");
    expect(serverBackupBlockReasonKey(unconfigured)).toBe(
      "backup.server.error.driveNotConfigured",
    );
  });

  it("drops a legacy plain_mode field and still blocks when the server says it cannot move", () => {
    const legacy = { ...STATUS, can_move: false, plain_mode: true };
    expect(normalizeServerBackupStatus(legacy)).not.toHaveProperty("plain_mode");
    expect(serverBackupActionMode(legacy)).toBe("blocked");
    expect(serverBackupBlockReasonKey(legacy)).toBe(
      "backup.server.error.cannotMove",
    );
  });

  it("blocks when the server reports it cannot move yet", () => {
    const status = { ...STATUS, can_move: false };
    expect(serverBackupActionMode(status)).toBe("blocked");
    expect(serverBackupBlockReasonKey(status)).toBe(
      "backup.server.error.cannotMove",
    );
  });

  it("hides actions when nothing is pending", () => {
    const status = { ...STATUS, pending: false };
    expect(serverBackupActionMode(status)).toBe("blocked");
    expect(serverBackupBlockReasonKey(status)).toBeNull();
  });
});

describe("server backup error mapping", () => {
  it("maps every contract error code to a localized key", () => {
    expect(serverBackupErrorKey("drive_not_configured")).toBe(
      "backup.server.error.driveNotConfigured",
    );
    expect(serverBackupErrorKey("drive_not_connected")).toBe(
      "backup.server.error.driveNotConnected",
    );
    expect(serverBackupErrorKey("vault_locked")).toBe(
      "backup.server.error.vaultLocked",
    );
    for (const code of [
      "encrypted_required",
      "plain_mode",
      "plain_mode_unsupported",
      "storage_mode_unsupported",
    ]) {
      expect(serverBackupErrorKey(code)).toBe(
        "backup.server.error.storageRequired",
      );
    }
    expect(serverBackupErrorKey("upload_failed")).toBe(
      "backup.server.error.uploadFailed",
    );
    expect(serverBackupErrorKey("verify_failed")).toBe(
      "backup.server.error.verifyFailed",
    );
    expect(serverBackupErrorKey("no_pending_backup")).toBe(
      "backup.server.error.noPending",
    );
    expect(serverBackupErrorKey("  UPLOAD_FAILED  ")).toBe(
      "backup.server.error.uploadFailed",
    );
    expect(serverBackupErrorKey("something_else")).toBe(
      "backup.server.error.generic",
    );
    expect(serverBackupErrorKey(null)).toBe("backup.server.error.generic");
  });

  it("maps API errors and network failures", () => {
    expect(
      serverBackupErrorKeyFor(new ApiError(409, "vault_locked", "locked")),
    ).toBe("backup.server.error.vaultLocked");
    expect(
      serverBackupErrorKeyFor(new ApiError(502, "verify_failed", "bad")),
    ).toBe("backup.server.error.verifyFailed");
    expect(
      serverBackupErrorKeyFor(new ApiError(0, "network_error", "offline")),
    ).toBe("backup.server.error.offline");
    expect(serverBackupErrorKeyFor(new ApiError(401, "unauthorized", "x"))).toBe(
      "backup.server.error.session",
    );
    expect(serverBackupErrorKeyFor(new Error("boom"))).toBe(
      "backup.server.error.generic",
    );
  });

  it("recognizes the export 409 and maps export errors", () => {
    const blocked = new ApiError(409, "server_backup_pending", "pending");
    expect(isServerBackupPendingError(blocked)).toBe(true);
    expect(isServerBackupPendingError(new ApiError(409, "conflict", "x"))).toBe(
      false,
    );
    expect(exportErrorKeyFor(blocked)).toBe("backup.server.exportBlocked");
    expect(exportErrorKeyFor(new ApiError(0, "network_error", "x"))).toBe(
      "backup.server.error.offline",
    );
    expect(exportErrorKeyFor(new Error("disk full"))).toBe(
      "settings.backup.failed",
    );
  });

  it("keeps every new key translated in en and cs", () => {
    for (const key of Object.keys(en)) {
      if (
        key.startsWith("backup.server.") ||
        key === "settings.backup.download" ||
        key === "settings.section.backup.title"
      ) {
        expect(cs[key as keyof typeof cs]?.trim(), key).toBeTruthy();
      }
    }
    expect(en["backup.server.summary"]).toContain("{count}");
    expect(en["backup.server.summary"]).toContain("{size}");
    expect(cs["backup.server.deleteConfirm.body"]).toContain("{count}");
    expect(cs["backup.server.deleteConfirm.body"]).toContain("{size}");
  });
});

describe("server backup refresh bus", () => {
  it("notifies every subscriber and survives a throwing one", () => {
    resetServerBackupRefreshListeners();
    let calls = 0;
    const unsubscribe = subscribeServerBackupRefresh(() => {
      calls += 1;
    });
    subscribeServerBackupRefresh(() => {
      throw new Error("broken");
    });
    requestServerBackupRefresh();
    expect(calls).toBe(1);
    unsubscribe();
    requestServerBackupRefresh();
    expect(calls).toBe(1);
    resetServerBackupRefreshListeners();
  });
});
