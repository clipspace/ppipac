import { describe, expect, it } from "vitest";

import {
  parsePendingRestore,
  parseRestoreStatus,
  preselectBackup,
  restoreErrorKey,
  restoreMessage,
  restorePollInterval,
  type PendingRestore,
  type RestoreBackup,
  type RestoreStatus,
} from "./drive-restore";
import { en } from "./i18n/locales/en";

const VAULT = {
  version: 1,
  mode: "encrypted",
  kdf: {
    algo: "argon2id",
    kek_source: "password",
    salt_b64: "c2FsdHNhbHQ=",
    m_cost: 19456,
    t_cost: 2,
    p_cost: 1,
  },
  wrapped_dek_b64: "AAAA",
  verifier_b64: "BBBB",
};

function backup(patch: Partial<RestoreBackup>): RestoreBackup {
  return {
    id: "b1",
    created_at: "2026-12-28T18:00:00Z",
    size: 1024,
    username: "alice",
    made_by_current_vault: false,
    problem: null,
    vault: (() => {
      const { verifier_b64: _verifier, ...vault } = VAULT;
      return vault;
    })() as RestoreBackup["vault"],
    ...patch,
  };
}

function status(patch: Partial<RestoreStatus> = {}): RestoreStatus {
  const parsed = parseRestoreStatus({
    restore: {
      id: "r1",
      active: true,
      state: "running",
      phase: "files",
      reason: null,
      retry_at: null,
      backup_id: "b1",
      backup_created_at: null,
      messages_restored_at: null,
      finished_at: null,
      download: { done_bytes: 0, total_bytes: 0 },
      chats: 0,
      messages: 0,
      files: {
        total: 2,
        done: 1,
        pending: 1,
        failed: 0,
        missing: 0,
        damaged: 0,
        total_bytes: 100,
        done_bytes: 50,
        never_backed_up: 0,
      },
      previous_copy_until: null,
    },
  });
  if (!parsed) throw new Error("fixture");
  return { ...parsed, ...patch };
}

describe("restore flow decisions", () => {
  it("maps every documented server error to a friendly translated line", () => {
    const cases: Array<[string, string]> = [
      ["backup_not_found", "settings.backupDrive.restore.failed.gone"],
      ["backup_other_username", "settings.backupDrive.restore.problem.otherUser"],
      ["backup_unreadable", "settings.backupDrive.restore.problem.damaged"],
      ["backup_unsupported", "settings.backupDrive.restore.problem.newer"],
      ["backup_key_wrong", "settings.backupDrive.restore.problem.damaged"],
      ["restore_in_progress", "settings.backupDrive.restore.error.running"],
      ["restore_switching", "settings.backupDrive.restore.error.switching"],
      ["vault_mismatch", "settings.backupDrive.restore.failed.secretChanged"],
      ["account_not_empty", "settings.backupDrive.restore.failed.notEmpty"],
      ["drive_not_configured", "settings.backupDrive.error.notConfigured"],
      ["drive_not_connected", "settings.backupDrive.error.notConnected"],
      ["drive_disconnecting", "settings.backupDrive.disconnecting"],
      ["drive_rate_limited", "settings.backupDrive.error.rateLimited"],
      ["drive_unavailable", "settings.backupDrive.error.unavailable"],
      ["locked", "settings.backupDrive.restore.unlockFirst"],
      ["reconnect_required", "settings.backupDrive.error.reconnect"],
    ];
    for (const [code, key] of cases) {
      const mapped = restoreErrorKey(code);
      expect(mapped).toBe(key);
      expect(en[mapped]).toBeTruthy();
    }
  });

  it("normalizes codes and falls back to a short friendly message", () => {
    expect(restoreErrorKey("  BACKUP_KEY_WRONG  ")).toBe(
      "settings.backupDrive.restore.problem.damaged",
    );
    expect(restoreErrorKey("something_new")).toBe(
      "settings.backupDrive.restore.failed.other",
    );
    expect(restoreErrorKey("")).toBe("settings.backupDrive.restore.failed.other");
    expect(restoreErrorKey(null)).toBe("settings.backupDrive.restore.failed.other");
    expect(restoreErrorKey(undefined)).toBe(
      "settings.backupDrive.restore.failed.other",
    );
  });

  it("maps a failed reason without replacing the actionable button", () => {
    expect(
      restoreMessage(
        status({ state: "failed", active: false, reason: "access_revoked" }),
      ),
    ).toMatchObject({
      key: "settings.backupDrive.media.accessRevoked",
      action: "reconnect",
    });
    expect(
      restoreMessage(status({ state: "failed", active: false, reason: "busy" })),
    ).toMatchObject({
      key: "settings.backupDrive.restore.failed.other",
      action: "start",
    });
  });

  it("keeps polling only while somebody still needs the file phase", () => {
    const files = status();
    expect(restorePollInterval(files, { visible: true, watched: false, pending: false })).toBeNull();
    expect(restorePollInterval(files, { visible: true, watched: true, pending: false })).toBe(3000);
    expect(
      restorePollInterval(status({ state: "waiting" }), {
        visible: true,
        watched: true,
        pending: false,
      }),
    ).toBe(5000);
    expect(
      restorePollInterval(files, { visible: true, watched: false, pending: true }),
    ).toBe(2000);
    expect(
      restorePollInterval(files, { visible: false, watched: true, pending: true }),
    ).toBeNull();
  });

  it("prefers a foreign backup but still falls back to the newest usable one", () => {
    const backups = [
      backup({ id: "own", made_by_current_vault: true }),
      backup({ id: "bad", problem: "other_username", vault: null }),
      backup({ id: "old", made_by_current_vault: null }),
    ];
    expect(preselectBackup(backups)?.id).toBe("old");
    expect(preselectBackup(backups.slice(0, 1))?.id).toBe("own");
    expect(preselectBackup(backups.slice(1, 2))).toBeNull();
  });

  it("parses a pending restore only with a complete wrapped encrypted vault", () => {
    const raw: PendingRestore = {
      user_id: "u1",
      backup_id: "b1",
      restore_id: null,
      previous_id: "r0",
      vault: VAULT as never,
    };
    expect(parsePendingRestore({ ...raw, restore_id: "  r1  " })).toMatchObject({
      restore_id: "r1",
      previous_id: "r0",
    });
    expect(parsePendingRestore({ ...raw, user_id: " " })).toBeNull();
    expect(parsePendingRestore({ ...raw, backup_id: null })).toBeNull();
    expect(parsePendingRestore({ ...raw, vault: { ...VAULT, mode: "plain" } })).toBeNull();
    expect(
      parsePendingRestore({
        ...raw,
        vault: (() => {
          const { verifier_b64: _verifier, ...vault } = VAULT;
          return vault;
        })(),
      }),
    ).toBeNull();
  });
});
