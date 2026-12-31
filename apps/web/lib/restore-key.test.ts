import { describe, expect, it, vi } from "vitest";
import type { EncryptedVault } from "@ppipac/contracts";

import {
  MAX_WRAPPED_DEK_B64_CHARS,
  base64ToBytes,
  bytesToBase64,
  createVault,
  unlockVault,
} from "./crypto";
import {
  dropRestoreKey,
  openBackupKey,
  prepareRestoreKey,
} from "./restore-key";

// Wrapping again uses the real cost, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const CHEAP = { m_cost: 64, t_cost: 1, p_cost: 1 };

/** What the server returns for an archive: the vault without its verifier. */
function archived({ verifier_b64: _verifier, ...vault }: EncryptedVault) {
  return vault;
}

async function accounts(kind: "password" | "pin" = "password") {
  const old = await createVault("alice", "old secret", CHEAP, kind);
  const now = await createVault("alice", "new secret", CHEAP, "password");
  return { old, now };
}

describe("openBackupKey", () => {
  it("opens a vault without a verifier", async () => {
    const { old } = await accounts();
    const dek = await openBackupKey(archived(old.vault), "old secret", "alice");
    expect(dek).toEqual(old.dek);
  });

  it("reports a wrong secret, a foreign username and a broken vault", async () => {
    const { old } = await accounts();
    const vault = archived(old.vault);
    await expect(openBackupKey(vault, "nope", "alice")).rejects.toMatchObject({
      code: "wrong_pin",
    });
    await expect(
      openBackupKey(vault, "old secret", "bob"),
    ).rejects.toMatchObject({ code: "wrong_pin" });
    await expect(
      openBackupKey({ ...vault, wrapped_dek_b64: "AAAA" }, "old secret", "alice"),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });

  it("calls a longer wrapped key damaged, not a wrong secret", async () => {
    const { old } = await accounts();
    const vault = archived(old.vault);
    const longer = base64ToBytes(vault.wrapped_dek_b64);
    const extra = new Uint8Array(longer.length + 1);
    extra.set(longer);
    extra[longer.length] = 7;
    await expect(
      openBackupKey(
        { ...vault, wrapped_dek_b64: bytesToBase64(extra) },
        "old secret",
        "alice",
      ),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });

  it("rejects an unreadable backup vault before asking for a secret", async () => {
    const { old } = await accounts();
    const vault = archived(old.vault);
    await expect(
      openBackupKey({ ...vault, wrapped_dek_b64: "%%%" }, "old secret", "alice"),
    ).rejects.toMatchObject({ code: "invalid_vault" });
    await expect(
      openBackupKey(
        { ...vault, kdf: { ...vault.kdf, m_cost: 4 } },
        "old secret",
        "alice",
      ),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });

  it("rejects oversized or empty wrapped keys before decoding", async () => {
    const { old } = await accounts();
    const vault = archived(old.vault);
    await expect(
      openBackupKey(
        {
          ...vault,
          wrapped_dek_b64: "A".repeat(MAX_WRAPPED_DEK_B64_CHARS + 1),
        },
        "old secret",
        "alice",
      ),
    ).rejects.toMatchObject({ code: "invalid_vault" });
    await expect(
      openBackupKey({ ...vault, wrapped_dek_b64: "" }, "old secret", "alice"),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });
});

describe("prepareRestoreKey", () => {
  it("keeps the secret and its kind of this account", async () => {
    const { old, now } = await accounts("pin");
    const { dek, vault } = await prepareRestoreKey({
      backup: archived(old.vault),
      current: now.vault,
      username: "alice",
      oldSecret: "old secret",
      currentSecret: "new secret",
    });
    expect(dek).toEqual(old.dek);
    expect(vault.kdf.kek_source).toBe("password");
    expect(await unlockVault(vault, "new secret", "alice")).toEqual(old.dek);
    await expect(
      unlockVault(vault, "old secret", "alice"),
    ).rejects.toMatchObject({ code: "wrong_pin" });
  });

  it("asks for today's secret only when the old one does not fit", async () => {
    const { old, now } = await accounts();
    const input = {
      backup: archived(old.vault),
      username: "alice",
      oldSecret: "old secret",
    };
    const same = await prepareRestoreKey({ ...input, current: old.vault });
    expect(same.dek).toEqual(old.dek);
    await expect(
      prepareRestoreKey({ ...input, current: now.vault }),
    ).rejects.toMatchObject({ name: "RestoreSecretError", which: "current" });
    await expect(
      prepareRestoreKey({
        ...input,
        current: now.vault,
        currentSecret: "typo",
      }),
    ).rejects.toMatchObject({ which: "current" });
  });

  it("blames the backup's secret first", async () => {
    const { old, now } = await accounts();
    await expect(
      prepareRestoreKey({
        backup: archived(old.vault),
        current: now.vault,
        username: "alice",
        oldSecret: "new secret",
      }),
    ).rejects.toMatchObject({ which: "backup" });
  });

  it("blames the backup for a foreign username", async () => {
    const { old, now } = await accounts();
    await expect(
      prepareRestoreKey({
        backup: archived(old.vault),
        current: now.vault,
        username: "bob",
        oldSecret: "old secret",
      }),
    ).rejects.toMatchObject({ name: "RestoreSecretError", which: "backup" });
  });

  it("does not report a damaged backup as a wrong secret", async () => {
    const { old, now } = await accounts();
    const damaged = { ...archived(old.vault), wrapped_dek_b64: "AAAA" };
    await expect(
      prepareRestoreKey({
        backup: damaged,
        current: now.vault,
        username: "alice",
        oldSecret: "old secret",
      }),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });

  it("keeps a PIN-wrapped current vault wrapped with its PIN", async () => {
    const old = await createVault("alice", "old secret", CHEAP, "password");
    const now = await createVault("alice", "new secret", CHEAP, "pin");
    const { dek, vault } = await prepareRestoreKey({
      backup: archived(old.vault),
      current: now.vault,
      username: "alice",
      oldSecret: "old secret",
      currentSecret: "new secret",
    });
    expect(vault.kdf.kek_source).toBe("pin");
    expect(vault.verifier_b64).not.toBe(now.vault.verifier_b64);
    expect(await unlockVault(vault, "new secret", "alice")).toEqual(dek);
  });

  it("drops a key safely, including when there is none", async () => {
    const { old, now } = await accounts();
    const key = await prepareRestoreKey({
      backup: archived(old.vault),
      current: now.vault,
      username: "alice",
      oldSecret: "old secret",
      currentSecret: "new secret",
    });
    dropRestoreKey(key);
    expect(key.dek.every((byte) => byte === 0)).toBe(true);
    expect(() => dropRestoreKey(null)).not.toThrow();
  });
});
