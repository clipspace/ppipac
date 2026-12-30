import { describe, expect, it, vi } from "vitest";
import type { EncryptedVault } from "@ppipac/contracts";

import { createVault, unlockVault } from "@ppipac/client-core";

import { openBackupKey, prepareRestoreKey } from "./restore-key";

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
});
