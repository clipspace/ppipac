import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  api,
  configureApi,
  deleteServerBackups,
  getServerBackupStatus,
  isApiError,
  moveServerBackups,
  setApiToken,
} from "@/lib/api";
import {
  SERVER_BACKUP_POLL_MS,
  attemptServerBackupAction,
  emptyServerBackupStatus,
  formatServerBackupSize,
  isExportBlockedByServerBackup,
  isServerBackupPendingError,
  isServerBackupUnsupportedError,
  parseServerBackupDeleteResult,
  parseServerBackupMoveResult,
  parseServerBackupStatus,
  serverBackupErrorKey,
  serverBackupErrorKeyFor,
  serverBackupGateState,
  serverBackupMoveBlockReason,
  serverBackupMoveMode,
  serverBackupPollInterval,
  serverBackupSignature,
  serverBackupSummary,
  shouldAutoMoveServerBackup,
  type ServerBackupStatus,
} from "@/lib/server-backup";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function jsonError(status: number, code: string, message = "failed"): Response {
  return json({ error: { code, message } }, status);
}

const PENDING: ServerBackupStatus = {
  pending: true,
  files: [
    {
      name: "alice-backup-2026-12-01.json.age",
      size_bytes: 2048,
      modified_at: "2026-12-01T10:00:00Z",
    },
    {
      name: "alice-backup-2026-12-02.json.age",
      size_bytes: 3072,
      modified_at: "2026-12-02T10:00:00Z",
    },
  ],
  total_bytes: 5120,
  drive_configured: true,
  drive_connected: false,
  can_move: false,
};

afterEach(() => {
  configureApi({
    getToken: () => null,
    onUnauthorized: null,
    onLocked: null,
  });
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("server backup status parsing", () => {
  it("parses the documented status shape", () => {
    expect(
      parseServerBackupStatus({
        ...PENDING,
        vault_locked: false,
        plain_mode: false,
      }),
    ).toEqual({
      ...PENDING,
      vault_locked: false,
      plain_mode: false,
    });
  });

  it("rejects a status without a boolean pending flag", () => {
    expect(parseServerBackupStatus(null)).toBeNull();
    expect(parseServerBackupStatus({ pending: "yes" })).toBeNull();
  });

  it("drops malformed file rows and leaves optional flags absent", () => {
    const parsed = parseServerBackupStatus({
      pending: true,
      files: [
        { name: "ok.age", size_bytes: 10, modified_at: "t" },
        { size_bytes: 99 },
        "nope",
      ],
      total_bytes: 10,
      drive_configured: true,
      drive_connected: false,
      can_move: false,
    });
    expect(parsed).toEqual({
      pending: true,
      files: [{ name: "ok.age", size_bytes: 10, modified_at: "t" }],
      total_bytes: 10,
      drive_configured: true,
      drive_connected: false,
      can_move: false,
    });
  });

  it("parses move and delete results", () => {
    expect(
      parseServerBackupMoveResult({
        moved_files: 2,
        bytes: 5120,
        drive_backup_id: "drive-1",
      }),
    ).toEqual({ moved_files: 2, bytes: 5120, drive_backup_id: "drive-1" });
    expect(parseServerBackupDeleteResult({ deleted_files: 2, bytes: 5120 })).toEqual(
      { deleted_files: 2, bytes: 5120 },
    );
    expect(parseServerBackupMoveResult(null)).toBeNull();
    expect(parseServerBackupDeleteResult("nope")).toBeNull();
  });
});

describe("server backup error mapping", () => {
  it("maps every documented move/delete error code to friendly copy", () => {
    expect(serverBackupErrorKey("vault_locked")).toBe(
      "settings.backupDrive.error.locked",
    );
    expect(serverBackupErrorKey("drive_not_configured")).toBe(
      "settings.backupDrive.error.notConfigured",
    );
    expect(serverBackupErrorKey("drive_not_connected")).toBe(
      "settings.backupDrive.error.notConnected",
    );
    expect(serverBackupErrorKey("plain_mode_unsupported")).toBe(
      "settings.backupDrive.error.plainMode",
    );
    expect(serverBackupErrorKey("plain_mode")).toBe(
      "settings.backupDrive.error.plainMode",
    );
    expect(serverBackupErrorKey("no_pending_backup")).toBe(
      "settings.serverBackup.error.noPending",
    );
    expect(serverBackupErrorKey("upload_failed")).toBe(
      "settings.serverBackup.error.uploadFailed",
    );
    expect(serverBackupErrorKey("verify_failed")).toBe(
      "settings.serverBackup.error.verifyFailed",
    );
    expect(serverBackupErrorKey("confirm_required")).toBe(
      "settings.serverBackup.error.confirmRequired",
    );
    expect(serverBackupErrorKey("server_backup_pending")).toBe(
      "settings.export.blockedPending",
    );
    expect(serverBackupErrorKey("something_new")).toBe(
      "settings.serverBackup.error.generic",
    );
  });

  it("maps ApiError kinds as well as codes", () => {
    expect(
      serverBackupErrorKeyFor(new ApiError(401, "unauthorized", "expired")),
    ).toBe("settings.backupDrive.error.session");
    expect(serverBackupErrorKeyFor(new ApiError(423, "locked", "locked"))).toBe(
      "settings.backupDrive.error.locked",
    );
    expect(
      serverBackupErrorKeyFor(new ApiError(409, "vault_locked", "locked")),
    ).toBe("settings.backupDrive.error.locked");
    expect(serverBackupErrorKeyFor(new Error("plain"))).toBe(
      "settings.serverBackup.error.generic",
    );
  });

  it("detects pending 409 server_backup_pending errors and unsupported old servers", () => {
    const pending = new ApiError(409, "server_backup_pending", "pending");
    expect(isServerBackupPendingError(pending)).toBe(true);
    expect(serverBackupErrorKeyFor(pending)).toBe(
      "settings.export.blockedPending",
    );
    expect(isServerBackupPendingError(new ApiError(409, "other", "other"))).toBe(
      false,
    );
    expect(isServerBackupPendingError({ code: "server_backup_pending" })).toBe(
      true,
    );
    expect(isServerBackupPendingError({ code: "server_backup_pending", status: 500 })).toBe(
      false,
    );
    expect(isServerBackupPendingError(null)).toBe(false);

    expect(isServerBackupUnsupportedError(new ApiError(404, "not_found", ""))).toBe(
      true,
    );
    expect(isServerBackupUnsupportedError(new ApiError(405, "unsupported", ""))).toBe(
      true,
    );
    expect(isServerBackupUnsupportedError(new ApiError(500, "internal_error", ""))).toBe(
      false,
    );
    expect(isServerBackupUnsupportedError(null)).toBe(false);
    expect(emptyServerBackupStatus()).toEqual({
      pending: false,
      files: [],
      total_bytes: 0,
      drive_configured: false,
      drive_connected: false,
      can_move: false,
    });
  });
});

describe("server backup move/delete decisions", () => {
  it("offers Drive connect while disconnected and blocks plain/not configured/locked", () => {
    expect(serverBackupMoveMode(PENDING)).toBe("connect");
    expect(serverBackupMoveBlockReason(PENDING)).toBeNull();

    const connected: ServerBackupStatus = {
      ...PENDING,
      drive_connected: true,
      can_move: true,
    };
    expect(serverBackupMoveMode(connected)).toBe("move");

    expect(
      serverBackupMoveBlockReason({ ...PENDING, plain_mode: true }),
    ).toBe("settings.backupDrive.error.plainMode");
    expect(
      serverBackupMoveBlockReason(PENDING, { plainMode: true }),
    ).toBe("settings.backupDrive.error.plainMode");
    expect(
      serverBackupMoveBlockReason({ ...PENDING, drive_configured: false }),
    ).toBe("settings.backupDrive.error.notConfigured");
    expect(
      serverBackupMoveBlockReason({ ...PENDING, vault_locked: true }),
    ).toBe("settings.backupDrive.error.locked");
    expect(
      serverBackupMoveBlockReason({ ...connected, can_move: false }),
    ).toBe("settings.serverBackup.error.notAvailable");
    expect(serverBackupMoveMode({ ...PENDING, plain_mode: true })).toBe(
      "blocked",
    );
  });

  it("auto-moves only when connected, allowed and unlocked", () => {
    const ready = { ...PENDING, drive_connected: true, can_move: true };
    expect(shouldAutoMoveServerBackup(ready)).toBe(true);
    expect(shouldAutoMoveServerBackup(PENDING)).toBe(false);
    expect(
      shouldAutoMoveServerBackup({ ...ready, vault_locked: true }),
    ).toBe(false);
    expect(shouldAutoMoveServerBackup({ ...ready, plain_mode: true })).toBe(
      false,
    );
    expect(shouldAutoMoveServerBackup({ ...ready, can_move: false })).toBe(
      false,
    );
    expect(shouldAutoMoveServerBackup({ ...ready, pending: false })).toBe(
      false,
    );
  });

  it("polls only while pending and visible", () => {
    expect(serverBackupPollInterval(PENDING, { visible: true })).toBe(
      SERVER_BACKUP_POLL_MS,
    );
    expect(serverBackupPollInterval(PENDING, { visible: false })).toBeNull();
    expect(
      serverBackupPollInterval({ ...PENDING, pending: false }, { visible: true }),
    ).toBeNull();
    expect(serverBackupPollInterval(null, { visible: true })).toBeNull();
  });

  it("keeps the forced gate non-dismissible and only open when unlocked and pending", () => {
    expect(serverBackupGateState("unlocked", PENDING)).toEqual({
      open: true,
      dismissible: false,
    });
    expect(serverBackupGateState("locked", PENDING).open).toBe(false);
    expect(serverBackupGateState("signedOut", PENDING).open).toBe(false);
    expect(
      serverBackupGateState("unlocked", { ...PENDING, pending: false }).open,
    ).toBe(false);
    expect(serverBackupGateState("unlocked", null).open).toBe(false);
  });

  it("formats counts, size and file signatures", () => {
    expect(serverBackupSummary(PENDING)).toEqual({ files: 2, size: "5.0 KB" });
    expect(formatServerBackupSize(0)).toBe("0 B");
    expect(serverBackupSignature(PENDING)).toContain("alice-backup");
    expect(serverBackupSignature({ ...PENDING, pending: false })).toBe("");
  });

  it("blocks export while pending or after a 409", () => {
    expect(isExportBlockedByServerBackup(PENDING, false)).toBe(true);
    expect(isExportBlockedByServerBackup(null, true)).toBe(true);
    expect(isExportBlockedByServerBackup(null, false)).toBe(false);
    expect(
      isExportBlockedByServerBackup({ ...PENDING, pending: false }, false),
    ).toBe(false);
  });
});

describe("server backup API wiring", () => {
  it("uses the documented status, move and delete endpoints", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/backup/server/status")) {
          return json({
            ...PENDING,
            vault_locked: false,
            plain_mode: false,
          });
        }
        if (url.endsWith("/backup/server/move")) {
          return json({ moved_files: 2, bytes: 5120, drive_backup_id: "b1" });
        }
        if (url.endsWith("/backup/server/delete")) {
          return json({ deleted_files: 2, bytes: 5120 });
        }
        return jsonError(404, "not_found");
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.getServerBackupStatus()).resolves.toMatchObject({
      pending: true,
      total_bytes: 5120,
    });
    await expect(api.moveServerBackups()).resolves.toEqual({
      moved_files: 2,
      bytes: 5120,
      drive_backup_id: "b1",
    });
    await expect(api.deleteServerBackups()).resolves.toEqual({
      deleted_files: 2,
      bytes: 5120,
    });

    const calls = fetchMock.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    expect(calls.map(([url]) => url)).toEqual([
      "/api/v1/backup/server/status",
      "/api/v1/backup/server/move",
      "/api/v1/backup/server/delete",
    ]);
    expect(calls[0]?.[1].method).toBe("GET");
    expect(calls[1]?.[1].method).toBe("POST");
    expect(calls[2]?.[1].method).toBe("POST");
    expect(JSON.parse(String(calls[2]?.[1].body))).toEqual({ confirm: true });
  });

  it("exposes standalone exported helpers too", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/backup/server/status")) return json(PENDING);
      if (url.endsWith("/backup/server/move")) {
        return json({ moved_files: 2, bytes: 5120 });
      }
      return json({ deleted_files: 2, bytes: 5120 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getServerBackupStatus()).resolves.toMatchObject({
      pending: true,
    });
    await expect(moveServerBackups()).resolves.toMatchObject({
      moved_files: 2,
    });
    await expect(deleteServerBackups()).resolves.toMatchObject({
      deleted_files: 2,
    });
  });

  it("maps a successful move/delete action through the shared attempt helper", async () => {
    setApiToken("token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ moved_files: 2, bytes: 5120 }))
      .mockResolvedValueOnce(json({ deleted_files: 2, bytes: 5120 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      attemptServerBackupAction(() => api.moveServerBackups()),
    ).resolves.toEqual({
      ok: true,
      result: { moved_files: 2, bytes: 5120 },
    });
    await expect(
      attemptServerBackupAction(() => api.deleteServerBackups()),
    ).resolves.toEqual({
      ok: true,
      result: { deleted_files: 2, bytes: 5120 },
    });
    const calls = fetchMock.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    expect(JSON.parse(String(calls[1]?.[1].body))).toEqual({ confirm: true });
  });

  it.each([
    ["vault_locked", "settings.backupDrive.error.locked"],
    ["drive_not_configured", "settings.backupDrive.error.notConfigured"],
    ["drive_not_connected", "settings.backupDrive.error.notConnected"],
    ["plain_mode_unsupported", "settings.backupDrive.error.plainMode"],
    ["no_pending_backup", "settings.serverBackup.error.noPending"],
    ["upload_failed", "settings.serverBackup.error.uploadFailed"],
    ["verify_failed", "settings.serverBackup.error.verifyFailed"],
  ] as const)(
    "maps move failure %s to %s",
    async (code, key) => {
      setApiToken("token");
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonError(409, code, "nope")),
      );
      const outcome = await attemptServerBackupAction(() =>
        api.moveServerBackups(),
      );
      expect(outcome).toEqual({ ok: false, key, code });
    },
  );

  it("maps delete confirm_required and refreshes after 409", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(400, "confirm_required", "confirm")),
    );
    await expect(
      attemptServerBackupAction(() => api.deleteServerBackups()),
    ).resolves.toEqual({
      ok: false,
      key: "settings.serverBackup.error.confirmRequired",
      code: "confirm_required",
    });
  });

  it("surfaces a 409 server_backup_pending from export", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(409, "server_backup_pending", "pending")),
    );
    const error = await api.exportAccount().catch((cause: unknown) => cause);
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).code).toBe("server_backup_pending");
    expect(serverBackupErrorKeyFor(error)).toBe(
      "settings.export.blockedPending",
    );
  });
});
