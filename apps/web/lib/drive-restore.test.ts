import { describe, expect, it } from "vitest";

import {
  canStopRestore,
  isRestoreUnsupported,
  parsePendingRestore,
  parseRestoreBackups,
  parseRestoreStatus,
  preselectBackup,
  restoreChangedNothing,
  restoreErrorKey,
  restoreMessage,
  restorePercent,
  restorePollInterval,
  restoreProgressText,
  restoreRetryTime,
  secretKind,
  settleRestore,
  shouldOfferRestore,
  shouldShowRestore,
  type PendingRestore,
  type RestoreStatus,
} from "./drive-restore";
import { en } from "./i18n/locales/en";

const KDF = {
  algo: "argon2id",
  kek_source: "password",
  salt_b64: "c2FsdHNhbHQ=",
  m_cost: 19456,
  t_cost: 2,
  p_cost: 1,
};
const VAULT = {
  version: 1,
  mode: "encrypted",
  kdf: KDF,
  wrapped_dek_b64: "AAAA",
  verifier_b64: "BBBB",
};

function backup(patch: Record<string, unknown> = {}) {
  const { verifier_b64: _verifier, ...vault } = VAULT;
  return {
    id: "file-1",
    created_at: "2026-12-28T18:00:00Z",
    size: 1234567,
    username: "alice",
    made_by_current_vault: false,
    problem: null,
    vault,
    ...patch,
  };
}

function reply(patch: Record<string, unknown> = {}) {
  return {
    current_vault: VAULT,
    account: { empty: true, chats: 0, messages: 0, files: 0 },
    backups: [backup()],
    ...patch,
  };
}

const RAW = {
  id: "r1",
  active: true,
  state: "running",
  phase: "files",
  reason: null,
  retry_at: null,
  backup_id: "file-1",
  backup_created_at: "2026-12-28T18:00:00Z",
  replace_existing: true,
  started_at: "2026-12-29T10:00:00Z",
  messages_restored_at: "2026-12-29T10:01:00Z",
  finished_at: null,
  download: { done_bytes: 50, total_bytes: 200 },
  chats: 42,
  messages: 15000,
  files: {
    total: 900,
    done: 120,
    pending: 778,
    failed: 2,
    missing: 1,
    damaged: 1,
    total_bytes: 1000,
    done_bytes: 255,
    never_backed_up: 3,
  },
  previous_copy_until: null,
};

function status(patch: Partial<RestoreStatus> = {}): RestoreStatus {
  const parsed = parseRestoreStatus({ restore: RAW });
  if (!parsed) throw new Error("fixture");
  return { ...parsed, ...patch };
}

const early = { messages_restored_at: null } as const;

describe("parsing", () => {
  it("tells no restore from an unusable reply", () => {
    expect(parseRestoreStatus({ restore: null })).toBeNull();
    expect(parseRestoreStatus({})).toBeUndefined();
    expect(parseRestoreStatus("<html>")).toBeUndefined();
    expect(
      parseRestoreStatus({ restore: { ...RAW, state: "dancing" } }),
    ).toBeUndefined();
    expect(status().files).toMatchObject({ total: 900, never_backed_up: 3 });
  });

  it("reads the backups and keeps unusable ones out of reach", () => {
    const list = parseRestoreBackups(
      reply({
        backups: [
          backup({ id: "a", problem: "other_username", username: "bob" }),
          backup({ id: "b", problem: "from_the_future" }),
          backup({ id: "c", vault: null }),
          backup({ id: "d" }),
          { size: 3 },
        ],
      }),
    );
    expect(list?.backups.map((entry) => [entry.id, entry.problem])).toEqual([
      ["a", "other_username"],
      ["b", "unsupported"],
      ["c", "unreadable"],
      ["d", null],
    ]);
    expect(list?.backups[0]?.vault).toBeNull();
  });

  it("refuses a list without the account or its vault", () => {
    expect(parseRestoreBackups(reply({ current_vault: null }))).toBeUndefined();
    expect(parseRestoreBackups(reply({ account: null }))).toBeUndefined();
  });

  it("rejects vaults with out-of-bounds KDF costs or oversized fields", () => {
    const badCost = { ...VAULT, kdf: { ...KDF, m_cost: 4_000_000_000 } };
    expect(parseRestoreBackups(reply({ current_vault: badCost }))).toBeUndefined();
    const hugeP = { ...VAULT, kdf: { ...KDF, p_cost: 99 } };
    expect(parseRestoreBackups(reply({ current_vault: hugeP }))).toBeUndefined();
    const hugeSalt = {
      ...VAULT,
      kdf: { ...KDF, salt_b64: "A".repeat(129) },
    };
    expect(
      parseRestoreBackups(reply({ current_vault: hugeSalt })),
    ).toBeUndefined();
    const hugeWrapped = { ...VAULT, wrapped_dek_b64: "A".repeat(257) };
    expect(
      parseRestoreBackups(reply({ current_vault: hugeWrapped })),
    ).toBeUndefined();
    const hugeVerifier = { ...VAULT, verifier_b64: "B".repeat(129) };
    expect(
      parseRestoreBackups(reply({ current_vault: hugeVerifier })),
    ).toBeUndefined();

    const { verifier_b64: _verifier, ...archiveVault } = VAULT;
    const list = parseRestoreBackups(
      reply({
        backups: [
          backup({
            id: "bad-vault",
            vault: { ...archiveVault, kdf: { ...KDF, m_cost: 4_000_000_000 } },
          }),
        ],
      }),
    );
    expect(list?.backups).toEqual([
      expect.objectContaining({
        id: "bad-vault",
        problem: "unreadable",
        vault: null,
      }),
    ]);
  });

  it("calls an account empty only when every number agrees", () => {
    const account = (patch: object) =>
      parseRestoreBackups(
        reply({
          account: { empty: true, chats: 0, messages: 0, files: 0, ...patch },
        }),
      )?.account.empty;
    expect(account({})).toBe(true);
    expect(account({ messages: 1 })).toBe(false);
    expect(account({ empty: undefined })).toBe(false);
  });

  it("recognizes a server without the feature", () => {
    expect(isRestoreUnsupported({ status: 404 })).toBe(true);
    expect(isRestoreUnsupported({ status: 501 })).toBe(true);
    expect(isRestoreUnsupported({ status: 500 })).toBe(false);
    expect(isRestoreUnsupported(new Error("offline"))).toBe(false);
  });
});

describe("choosing a backup", () => {
  const list = (...entries: object[]) => {
    const parsed = parseRestoreBackups(
      reply({ backups: entries.map((entry) => backup({ ...entry })) }),
    );
    if (!parsed) throw new Error("fixture");
    return parsed;
  };

  it("skips the almost empty backup of the new account", () => {
    const { backups } = list(
      { id: "own", made_by_current_vault: true },
      { id: "foreign", problem: "other_username" },
      { id: "old", made_by_current_vault: null },
    );
    expect(preselectBackup(backups)?.id).toBe("old");
    expect(preselectBackup(backups.slice(0, 2))?.id).toBe("own");
    expect(preselectBackup(backups.slice(1, 2))).toBeNull();
  });

  it("offers a restore by itself only for an empty account", () => {
    expect(shouldOfferRestore(list({}))).toBe(true);
    expect(shouldOfferRestore(list({ made_by_current_vault: true }))).toBe(
      false,
    );
    const full = list({});
    full.account.empty = false;
    expect(shouldOfferRestore(full)).toBe(false);
  });

  it("asks for the PIN when the vault does not name its secret", () => {
    expect(secretKind({ kdf: KDF as never })).toBe("password");
    expect(
      secretKind({ kdf: { ...KDF, kek_source: undefined } as never }),
    ).toBe("pin");
  });
});

describe("progress", () => {
  const seen = { visible: true, watched: true, pending: false };

  it("polls while something changes and somebody needs it", () => {
    const loading = status({ ...early, phase: "downloading" });
    expect(restorePollInterval(loading, seen)).toBe(2000);
    expect(restorePollInterval(loading, { ...seen, watched: false })).toBe(
      2000,
    );
    expect(restorePollInterval(loading, { ...seen, visible: false })).toBeNull();
    expect(restorePollInterval(status(), seen)).toBe(3000);
    expect(restorePollInterval(status({ state: "waiting" }), seen)).toBe(5000);
    expect(restorePollInterval(status(), { ...seen, watched: false })).toBeNull();
    expect(restorePollInterval(status({ active: false }), seen)).toBeNull();
    expect(restorePollInterval(null, seen)).toBeNull();
    expect(restorePollInterval(null, { ...seen, pending: true })).toBe(2000);
  });

  it("has a message for every state and reason the server documents", () => {
    const cases: Array<[Partial<RestoreStatus>, string, string | null]> = [
      [{ state: "waiting", reason: "vault_locked" }, "wait.locked", null],
      [{ state: "waiting", reason: "offline" }, "wait.offline", null],
      [{ state: "waiting", reason: "rate_limited" }, "wait.rateLimited", null],
      [
        { state: "waiting", reason: "server_disk_full" },
        "wait.serverFull",
        null,
      ],
      [
        { state: "blocked", reason: "drive_not_connected" },
        "blocked.notConnected",
        "reconnect",
      ],
      [
        { state: "blocked", reason: "other_google_account" },
        "blocked.otherAccount",
        "reconnect",
      ],
      [{ state: "done", active: false }, "doneExcept", "retry"],
      [{ state: "cancelled", active: false }, "stopped", "retry"],
      [{ state: "cancelled", active: false, ...early }, "cancelled", "start"],
      ...(
        [
          ["interrupted", "failed.interrupted"],
          ["vault_locked", "failed.locked"],
          ["backup_damaged", "problem.damaged"],
          ["backup_gone", "failed.gone"],
          ["account_not_empty", "failed.notEmpty"],
          ["vault_changed", "failed.secretChanged"],
          ["offline", "failed.offline"],
          ["server_disk_full", "failed.serverFull"],
          ["busy", "failed.other"],
          ["internal", "failed.other"],
        ] as const
      ).map(
        ([reason, key]): [Partial<RestoreStatus>, string, string] => [
          { state: "failed", active: false, reason, ...early },
          key,
          "start",
        ],
      ),
    ];
    for (const [patch, key, action] of cases) {
      const message = restoreMessage(status(patch));
      expect(message.key).toBe(`settings.backupDrive.restore.${key}`);
      expect(message.action).toBe(action);
      expect(en[message.key]).toBeTruthy();
    }
    expect(
      restoreMessage(status({ state: "blocked", reason: "access_revoked" })),
    ).toMatchObject({
      key: "settings.backupDrive.media.accessRevoked",
      action: "reconnect",
    });
  });

  it("measures by size and never claims to be finished too early", () => {
    expect(restorePercent(status())).toBe(25);
    const files = { ...status().files, done: 899, done_bytes: 1000 };
    expect(restorePercent(status({ files }))).toBe(99);
    expect(restorePercent(status({ phase: "downloading" }))).toBe(25);
    expect(restorePercent(status({ phase: "checking" }))).toBeNull();
    const none = { ...files, total: 0, done: 0, total_bytes: 0, done_bytes: 0 };
    expect(restorePercent(status({ files: none }))).toBeNull();
  });

  it("writes the numbers out", () => {
    const t = (key: keyof typeof en, params: Record<string, unknown> = {}) =>
      en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
    expect(restoreProgressText(status(), "en", t)).toBe(
      "120 of 900 files (255 B of 1,000 B)",
    );
    expect(restoreProgressText(status({ phase: "switching" }), "en", t)).toBeNull();
  });

  it("shows the next attempt only while it is ahead", () => {
    const now = new Date("2026-12-29T10:00:00Z");
    const waiting = status({
      state: "waiting",
      reason: "offline",
      retry_at: "2026-12-29T10:05:00Z",
    });
    expect(restoreRetryTime(waiting, now, "en")).toMatch(/\d/);
    expect(
      restoreRetryTime(waiting, new Date("2026-12-29T10:06:00Z"), "en"),
    ).toBeNull();
  });

  it("can be stopped except while the messages are swapped", () => {
    expect(canStopRestore(status())).toBe(true);
    expect(canStopRestore(status({ phase: "switching" }))).toBe(false);
    expect(canStopRestore(status({ active: false }))).toBe(false);
  });

  it("lets an old finished restore go, but not one with work left", () => {
    const files = { ...status().files, failed: 0 };
    const done = status({
      state: "done",
      active: false,
      finished_at: "2026-12-29T12:00:00Z",
      files,
    });
    expect(shouldShowRestore(done, new Date("2026-12-30T12:00:00Z"))).toBe(true);
    const later = new Date("2027-02-01T12:00:00Z");
    expect(shouldShowRestore(done, later)).toBe(false);
    expect(
      shouldShowRestore({ ...done, files: { ...files, failed: 1 } }, later),
    ).toBe(true);
    expect(shouldShowRestore(null, later)).toBe(false);
  });

  it("says that nothing changed after an early failure", () => {
    const failed = status({ state: "failed", active: false, ...early });
    expect(restoreChangedNothing(failed)).toBe(true);
    expect(restoreChangedNothing(status({ state: "done" }))).toBe(false);
  });

  it("maps request errors", () => {
    expect(restoreErrorKey("backup_key_wrong")).toContain("problem.damaged");
    expect(restoreErrorKey("reconnect_required")).toBe(
      "settings.backupDrive.error.reconnect",
    );
    expect(restoreErrorKey(null)).toContain("failed.other");
  });
});

describe("taking over the restored account", () => {
  const pending: PendingRestore = {
    user_id: "u1",
    backup_id: "file-1",
    restore_id: "r1",
    previous_id: "r0",
    vault: VAULT as never,
  };
  const waiting = status({ ...early, phase: "checking" });

  it("waits for the messages and then adopts the vault that was sent", () => {
    expect(settleRestore(waiting, pending, null)).toEqual({ kind: "none" });
    expect(settleRestore(status(), pending, null)).toEqual({
      kind: "adopt",
      vault: VAULT,
    });
  });

  it("recognizes its own restore after the reply to the start got lost", () => {
    const lost = { ...pending, restore_id: null };
    expect(settleRestore(status(), lost, "r0").kind).toBe("adopt");
    const old = status({ id: "r0", active: false, state: "done" });
    expect(settleRestore(old, lost, "r0")).toEqual({ kind: "discard" });
  });

  it("keeps the old vault when the restore never got to the messages", () => {
    for (const state of ["failed", "cancelled"] as const) {
      expect(
        settleRestore({ ...waiting, active: false, state }, pending, null),
      ).toEqual({ kind: "discard" });
    }
    expect(settleRestore(null, pending, null)).toEqual({ kind: "discard" });
  });

  it("notices a restore made on another device once", () => {
    expect(settleRestore(status(), null, "r0")).toEqual({
      kind: "adopt",
      vault: null,
    });
    expect(settleRestore(status(), null, "r1")).toEqual({ kind: "none" });
    expect(settleRestore(null, null, null)).toEqual({ kind: "none" });
  });

  it("reads back what was stored and nothing else", () => {
    expect(parsePendingRestore(JSON.parse(JSON.stringify(pending)))).toEqual(
      pending,
    );
    expect(parsePendingRestore({ ...pending, vault: {} })).toBeNull();
    expect(parsePendingRestore(null)).toBeNull();
  });
});
