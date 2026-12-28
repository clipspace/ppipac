import { describe, expect, it } from "vitest";
import type { PlainVault } from "@ppipac/contracts";

import {
  base64ToBytes,
  bytesToBase64,
  changeVaultSecret,
  computeVerifier,
  createVault,
  unlockVault,
  verifyDek,
  VaultUnlockError,
} from "@/lib/crypto";

const FAST_COST = { m_cost: 8_192, t_cost: 1, p_cost: 1 };
const USERNAME = "alice";
const PIN = "correct horse battery";

describe("vault crypto", () => {
  it("wraps and unwraps a DEK with the documented format", async () => {
    const { vault, dek } = await createVault(USERNAME, PIN, FAST_COST);

    expect(vault.version).toBe(1);
    expect(vault.mode).toBe("encrypted");
    expect(vault.kdf.algo).toBe("argon2id");
    expect(vault.kdf.m_cost).toBe(FAST_COST.m_cost);
    expect(vault.kdf.t_cost).toBe(FAST_COST.t_cost);
    expect(vault.kdf.p_cost).toBe(FAST_COST.p_cost);
    expect(base64ToBytes(vault.kdf.salt_b64)).toHaveLength(16);
    expect(base64ToBytes(vault.wrapped_dek_b64)).toHaveLength(24 + 32 + 16);
    expect(base64ToBytes(vault.verifier_b64)).toHaveLength(32);
    expect(bytesToBase64(dek)).toHaveLength(44);

    const unlocked = await unlockVault(vault, PIN, USERNAME);
    expect(bytesToBase64(unlocked)).toBe(bytesToBase64(dek));
    expect(verifyDek(vault, unlocked, USERNAME)).toBe(true);
  });

  it("rejects a wrong PIN without returning key material", async () => {
    const { vault } = await createVault(USERNAME, PIN, FAST_COST);

    await expect(unlockVault(vault, "wrong pin entirely", USERNAME)).rejects.toMatchObject({
      name: "VaultUnlockError",
      code: "wrong_pin",
    });

    await expect(unlockVault(vault, PIN, USERNAME)).resolves.toBeInstanceOf(Uint8Array);
  });

  it("computes the documented verifier", async () => {
    const { vault, dek } = await createVault(USERNAME, PIN, FAST_COST);
    const expected = computeVerifier(dek, USERNAME);
    expect(bytesToBase64(expected)).toBe(vault.verifier_b64);
    expect(verifyDek(vault, new Uint8Array(32), USERNAME)).toBe(false);
  });

  it("binds the wrapped key to the username", async () => {
    const { vault } = await createVault(USERNAME, PIN, FAST_COST);
    await expect(unlockVault(vault, PIN, "bob")).rejects.toBeInstanceOf(VaultUnlockError);
  });

  it("rejects a plain vault and bad KDF cost", async () => {
    const plain: PlainVault = { version: 1, mode: "plain" };
    await expect(unlockVault(plain, PIN, USERNAME)).rejects.toMatchObject({
      code: "invalid_vault",
    });

    const { vault } = await createVault(USERNAME, PIN, FAST_COST);
    const badVault = { ...vault, kdf: { ...vault.kdf, m_cost: 1 } };
    await expect(unlockVault(badVault, PIN, USERNAME)).rejects.toMatchObject({
      code: "invalid_vault",
    });
  });

  it("enforces the minimum PIN length at creation", async () => {
    await expect(createVault(USERNAME, "123", FAST_COST)).rejects.toThrow();
  });
});

describe("changeVaultSecret", () => {
  it("moves the same key to the new secret and keeps the secret source", async () => {
    const { vault, dek } = await createVault("alice", "old password", FAST_COST, "password");
    const moved = await changeVaultSecret(vault, "old password", "new password", "alice", FAST_COST);
    expect(await unlockVault(moved, "new password", "alice")).toEqual(dek);
    expect(moved.kdf.kek_source).toBe("password");
    expect(moved.verifier_b64).toBe(vault.verifier_b64);
    await expect(unlockVault(moved, "old password", "alice")).rejects.toMatchObject({
      code: "wrong_pin",
    });
  });

  it("refuses a wrong current secret", async () => {
    const { vault } = await createVault("alice", "old password", FAST_COST, "password");
    await expect(
      changeVaultSecret(vault, "not it at all", "new password", "alice", FAST_COST),
    ).rejects.toMatchObject({ code: "wrong_pin" });
  });
});
