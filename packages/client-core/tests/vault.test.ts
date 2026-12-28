import { describe, expect, it } from "vitest";

import {
  DEK_BYTES,
  DEFAULT_KDF,
  PIN_MIN_LENGTH,
  QUICK_PIN_MIN_LENGTH,
  VaultUnlockError,
  base64ToBytes,
  bytesToBase64,
  changeVaultSecret,
  computeVerifier,
  constantTimeEqual,
  createVault,
  kdfNeedsRefresh,
  pinMeetsMinimum,
  pinStrength,
  rewrapVault,
  unlockVault,
  unwrapDekWithPin,
  verifyDek,
  wrapDekForPin,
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

  it("re-wraps an open vault with a cheaper cost and keeps the verifier", async () => {
    const { vault, dek } = await createVault("alice", PIN, COST);
    const lighter = { m_cost: 512, t_cost: 1, p_cost: 1 };

    const rewrapped = await rewrapVault(vault, dek, "alice", PIN, lighter);

    expect(rewrapped.verifier_b64).toBe(vault.verifier_b64);
    expect(rewrapped.kdf).toMatchObject({
      kek_source: "pin",
      m_cost: 512,
      t_cost: 1,
      p_cost: 1,
    });
    // A fresh salt and nonce, so the wrapped blob must differ.
    expect(rewrapped.kdf.salt_b64).not.toBe(vault.kdf.salt_b64);
    expect(rewrapped.wrapped_dek_b64).not.toBe(vault.wrapped_dek_b64);
    expect(await unlockVault(rewrapped, PIN, "alice")).toEqual(dek);
  });

  it("refuses to re-wrap a key that does not match the verifier", async () => {
    const { vault } = await createVault("alice", PIN, COST);
    const other = await createVault("alice", PIN, COST);

    await expect(
      rewrapVault(vault, other.dek, "alice", PIN, COST),
    ).rejects.toMatchObject({ code: "verifier_mismatch" });
  });

  it("flags only parameters heavier than the current default", () => {
    expect(kdfNeedsRefresh(DEFAULT_KDF)).toBe(false);
    expect(
      kdfNeedsRefresh({ ...DEFAULT_KDF, m_cost: DEFAULT_KDF.m_cost + 8 }),
    ).toBe(true);
    expect(
      kdfNeedsRefresh({ ...DEFAULT_KDF, t_cost: DEFAULT_KDF.t_cost + 1 }),
    ).toBe(true);
    expect(kdfNeedsRefresh(COST)).toBe(false);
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

describe("quick unlock wrap", () => {
  it("seals the DEK with a PIN and opens it again", async () => {
    const dek = new Uint8Array(DEK_BYTES).fill(7);
    const wrap = await wrapDekForPin("alice", "123456", dek, COST);
    expect(wrap.version).toBe(1);
    expect(wrap.kdf.m_cost).toBe(COST.m_cost);

    const opened = await unwrapDekWithPin(wrap, "123456", "alice");
    expect(opened).toEqual(dek);
  });

  it("rejects a wrong PIN, a different user and a tampered blob", async () => {
    const dek = new Uint8Array(DEK_BYTES).fill(9);
    const wrap = await wrapDekForPin("alice", "123456", dek, COST);

    await expect(unwrapDekWithPin(wrap, "654321", "alice")).rejects.toMatchObject({
      code: "wrong_pin",
    });
    await expect(unwrapDekWithPin(wrap, "123456", "bob")).rejects.toMatchObject({
      code: "wrong_pin",
    });

    const tampered = {
      ...wrap,
      wrapped_dek_b64: wrap.wrapped_dek_b64.slice(0, -4) + "AAAA",
    };
    await expect(unwrapDekWithPin(tampered, "123456", "alice")).rejects.toBeInstanceOf(
      VaultUnlockError,
    );
    await expect(
      unwrapDekWithPin({ ...wrap, version: 2 as 1 }, "123456", "alice"),
    ).rejects.toMatchObject({ code: "invalid_vault" });
  });

  it("accepts a 4- or 5-digit PIN and rejects 3 digits", async () => {
    expect(QUICK_PIN_MIN_LENGTH).toBe(4);
    for (const pin of ["1234", "12345"]) {
      const dek = new Uint8Array(DEK_BYTES).fill(5);
      const wrap = await wrapDekForPin("alice", pin, dek, COST);
      const opened = await unwrapDekWithPin(wrap, pin, "alice");
      expect(opened).toEqual(dek);
    }
    await expect(
      wrapDekForPin("alice", "123", new Uint8Array(DEK_BYTES), COST),
    ).rejects.toThrow(/at least 4/);
  });

  it("refuses a short PIN or a DEK of the wrong size", async () => {
    await expect(
      wrapDekForPin("alice", "123", new Uint8Array(DEK_BYTES), COST),
    ).rejects.toThrow(/at least/);
    await expect(
      wrapDekForPin("alice", "123456", new Uint8Array(8), COST),
    ).rejects.toBeInstanceOf(VaultUnlockError);
  });
});

describe("changeVaultSecret", () => {
  it("moves the same key to the new secret and keeps the secret source", async () => {
    const { vault, dek } = await createVault("alice", "old password", COST, "password");
    const moved = await changeVaultSecret(vault, "old password", "new password", "alice", COST);
    expect(await unlockVault(moved, "new password", "alice")).toEqual(dek);
    expect(moved.kdf.kek_source).toBe("password");
    expect(moved.verifier_b64).toBe(vault.verifier_b64);
    await expect(unlockVault(moved, "old password", "alice")).rejects.toMatchObject({
      code: "wrong_pin",
    });
  });

  it("refuses a wrong current secret", async () => {
    const { vault } = await createVault("alice", "old password", COST, "password");
    await expect(
      changeVaultSecret(vault, "not it at all", "new password", "alice", COST),
    ).rejects.toMatchObject({ code: "wrong_pin" });
  });
});
