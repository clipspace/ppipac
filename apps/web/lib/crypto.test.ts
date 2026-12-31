import { describe, expect, it } from "vitest";
import type { PlainVault } from "@ppipac/contracts";

import {
  base64ToBytes,
  bytesToBase64,
  changeVaultSecret,
  computeVerifier,
  createVault,
  decideUnlockKey,
  isNetworkFailure,
  openCachePayload,
  openOutboxMedia,
  openOutboxPayload,
  sealCachePayload,
  sealOutboxMedia,
  sealOutboxPayload,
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

  it("rejects hostile KDF costs and oversized base64 vault fields", async () => {
    const { vault } = await createVault(USERNAME, PIN, FAST_COST);
    for (const kdf of [
      { m_cost: 4_000_000_000, t_cost: 1, p_cost: 1 },
      { m_cost: 19_456, t_cost: 1000, p_cost: 1 },
      { m_cost: 19_456, t_cost: 2, p_cost: 1000 },
    ]) {
      await expect(
        unlockVault({ ...vault, kdf: { ...vault.kdf, ...kdf } }, PIN, USERNAME),
      ).rejects.toMatchObject({ code: "invalid_vault" });
    }
    await expect(
      unlockVault(
        { ...vault, kdf: { ...vault.kdf, salt_b64: "A".repeat(4096) } },
        PIN,
        USERNAME,
      ),
    ).rejects.toMatchObject({ code: "invalid_vault" });
    await expect(
      unlockVault(
        { ...vault, wrapped_dek_b64: "A".repeat(4096) },
        PIN,
        USERNAME,
      ),
    ).rejects.toMatchObject({ code: "invalid_vault" });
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

describe("offline unlock decision", () => {
  it("accepts a key the server confirmed (or when there was nothing to send)", () => {
    expect(decideUnlockKey()).toBe("unlock");
    expect(decideUnlockKey(null)).toBe("unlock");
    expect(isNetworkFailure(undefined)).toBe(false);
  });

  it("keeps the locally verified key on transport and server-down failures", () => {
    for (const error of [
      { status: 0, code: "server_unreachable" },
      { status: 0, code: "network_error" },
      { status: 0, code: "timeout" },
      { status: 500 },
      { status: 502, code: "bridge_unavailable" },
      { status: 503, code: "server_unreachable" },
      { code: "http_504" },
    ]) {
      expect(isNetworkFailure(error)).toBe(true);
      expect(decideUnlockKey(error)).toBe("keep");
    }
  });

  it("zeroizes when the server answered and rejected the key or the error is local", () => {
    for (const error of [
      { status: 401, code: "unauthorized" },
      { status: 403, code: "forbidden" },
      { status: 423, code: "locked" },
      { status: 400, code: "bad_request" },
      { status: 0, code: "aborted" },
      new Error("local bug"),
      "not an error object",
    ]) {
      expect(decideUnlockKey(error)).toBe("zeroize");
    }
  });
});

describe("encrypted chat cache payloads", () => {
  const dek = new Uint8Array(32).fill(7);
  const otherDek = new Uint8Array(32).fill(9);

  it("round-trips unicode JSON bound to the user and key", () => {
    const plaintext = JSON.stringify({
      chats: [{ id: "c1", title: "Příliš žluťoučký kůň" }],
      messages: [{ text: "ahoj 🌍" }],
    });
    const sealed = sealCachePayload(dek, "alice", plaintext);
    expect(sealed).not.toContain("ahoj");
    expect(sealed).not.toContain("Příliš");
    expect(openCachePayload(dek, "alice", sealed)).toBe(plaintext);
    expect(openCachePayload(otherDek, "alice", sealed)).toBeNull();
    expect(openCachePayload(dek, "bob", sealed)).toBeNull();
  });

  it("rejects tampered or malformed envelopes without throwing", () => {
    const sealed = sealCachePayload(dek, "alice", "secret");
    const bytes = base64ToBytes(sealed);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
    expect(openCachePayload(dek, "alice", bytesToBase64(bytes))).toBeNull();
    expect(openCachePayload(dek, "alice", "not-base64!!")).toBeNull();
    expect(openCachePayload(dek, "alice", "")).toBeNull();
  });

  it("refuses a key of the wrong length", () => {
    expect(() => sealCachePayload(new Uint8Array(16), "alice", "x")).toThrow();
    expect(openCachePayload(new Uint8Array(16), "alice", "AAAA")).toBeNull();
  });
});

describe("encrypted outbox payloads", () => {
  const dek = new Uint8Array(32).fill(7);
  const otherDek = new Uint8Array(32).fill(9);

  it("round-trips sealed payloads and media bound to user and client id", () => {
    const sealed = sealOutboxPayload(dek, "alice", '{"text":"secret"}');
    expect(sealed).not.toContain("secret");
    expect(openOutboxPayload(dek, "alice", sealed)).toBe('{"text":"secret"}');
    expect(openOutboxPayload(otherDek, "alice", sealed)).toBeNull();
    expect(openOutboxPayload(dek, "bob", sealed)).toBeNull();

    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const sealedMedia = sealOutboxMedia(dek, "alice", "client-1", bytes);
    expect(sealedMedia).not.toEqual(bytes);
    expect(openOutboxMedia(dek, "alice", "client-1", sealedMedia)).toEqual(bytes);
    expect(openOutboxMedia(dek, "alice", "client-2", sealedMedia)).toBeNull();
    expect(openOutboxMedia(otherDek, "alice", "client-1", sealedMedia)).toBeNull();
  });
});
