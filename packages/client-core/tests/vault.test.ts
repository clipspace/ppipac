import { describe, expect, it } from "vitest";

import {
  DEK_BYTES,
  PIN_MIN_LENGTH,
  VaultUnlockError,
  base64ToBytes,
  bytesToBase64,
  computeVerifier,
  constantTimeEqual,
  createVault,
  pinMeetsMinimum,
  pinStrength,
  unlockVault,
  verifyDek,
  zeroize,
} from "../src/vault.js";

const COST = { m_cost: 1024, t_cost: 1, p_cost: 1 };
const PIN = "correct horse battery staple";

describe("vault", () => {
  it("creates and unlocks a vault roundtrip", async () => {
    const { vault, dek } = await createVault("alice", PIN, COST);
    expect(vault.mode).toBe("encrypted");
    expect(vault.kdf.algo).toBe("argon2id");
    expect(dek).toHaveLength(DEK_BYTES);

    const unlocked = await unlockVault(vault, PIN, "alice");
    expect(unlocked).toEqual(dek);
    expect(verifyDek(vault, unlocked, "alice")).toBe(true);
  });

  it("rejects a wrong PIN", async () => {
    const { vault } = await createVault("alice", PIN, COST);

    await expect(unlockVault(vault, "wrong pin", "alice")).rejects.toBeInstanceOf(
      VaultUnlockError,
    );
    await expect(unlockVault(vault, "wrong pin", "alice")).rejects.toMatchObject({
      code: "wrong_pin",
    });
  });

  it("computes a stable verifier and stores it in the vault", async () => {
    const { vault, dek } = await createVault("alice", PIN, COST);
    const verifier = computeVerifier(dek, "alice");

    expect(computeVerifier(dek, "alice")).toEqual(verifier);
    expect(bytesToBase64(verifier)).toBe(vault.verifier_b64);
    expect(computeVerifier(dek, "bob")).not.toEqual(verifier);
  });

  it("fails for a different username", async () => {
    const { vault, dek } = await createVault("alice", PIN, COST);

    expect(verifyDek(vault, dek, "bob")).toBe(false);
    await expect(unlockVault(vault, PIN, "bob")).rejects.toMatchObject({
      code: "wrong_pin",
    });
  });

  it("round-trips base64 bytes and zeroizes buffers", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);

    const secret = new Uint8Array([1, 2, 3]);
    zeroize(secret, null, undefined);
    expect(secret).toEqual(new Uint8Array([0, 0, 0]));
  });

  it("compares bytes in constant time for equal lengths", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(
      true,
    );
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(
      false,
    );
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(
      false,
    );
  });

  it("enforces the minimum PIN length and reports strength", () => {
    expect(pinMeetsMinimum("12345")).toBe(false);
    expect(pinMeetsMinimum("123456")).toBe(true);
    expect(pinStrength("123").score).toBe(0);
    expect(pinStrength("a much longer passphrase with words").score).toBe(4);
    expect(PIN_MIN_LENGTH).toBe(6);
  });

  it("labels the secret the vault was created with", async () => {
    const pinVault = await createVault("alice", PIN, COST);
    expect(pinVault.vault.kdf.kek_source).toBe("pin");

    const passwordVault = await createVault("alice", PIN, COST, "password");
    expect(passwordVault.vault.kdf.kek_source).toBe("password");
    expect(await unlockVault(passwordVault.vault, PIN, "alice")).toEqual(
      passwordVault.dek,
    );
    await expect(
      unlockVault(passwordVault.vault, "not the password", "alice"),
    ).rejects.toMatchObject({ code: "wrong_pin" });
  });

  it("requires eight characters when the password is the source", async () => {
    await expect(createVault("alice", "short", COST, "password")).rejects.toThrow(
      /at least 8 characters/,
    );
  });

  it("treats a vault without kek_source as PIN-protected", async () => {
    const { vault, dek } = await createVault("alice", PIN, COST);
    const legacy = JSON.parse(JSON.stringify(vault)) as typeof vault;
    delete legacy.kdf.kek_source;
    expect(await unlockVault(legacy, PIN, "alice")).toEqual(dek);
  });

  it("refuses to create a vault with a short PIN", async () => {
    await expect(createVault("alice", "123", COST)).rejects.toThrow(
      /PIN must be at least/,
    );
  });
});
