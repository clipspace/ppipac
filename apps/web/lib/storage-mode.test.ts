import { afterEach, describe, expect, it } from "vitest";

import {
  encryptedAccountFields,
  ENCRYPTED_STORAGE_MODE,
  ENCRYPTED_STORAGE_REQUIRED_MESSAGE,
  isPlainStorageCode,
  isPlainStorageError,
  isPlainStorageMode,
  isPlainVault,
  payloadHasPlainStorage,
  storedSessionHasLegacyPlain,
} from "./storage-mode";
import {
  readStoredChatCache,
  readStoredSession,
  updateStoredSession,
  writeStoredChatCache,
  writeStoredSession,
} from "./storage";
import type { EncryptedVault } from "@ppipac/contracts";

const VAULT: EncryptedVault = {
  version: 1,
  mode: "encrypted",
  kdf: {
    algo: "argon2id",
    kek_source: "password",
    salt_b64: "c2FsdA==",
    m_cost: 19_456,
    t_cost: 2,
    p_cost: 1,
  },
  wrapped_dek_b64: "AAAA",
  verifier_b64: "BBBB",
};

class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(index: number) {
    return Array.from(this.data.keys())[index] ?? null;
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  clear() {
    this.data.clear();
  }
}

function installWindow() {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  Object.defineProperty(globalThis, "window", {
    value: { sessionStorage: session, localStorage: local },
    configurable: true,
    writable: true,
  });
  return { session, local };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

describe("plain storage detection", () => {
  it("recognizes legacy plain users, vaults and nested payloads", () => {
    expect(isPlainStorageMode("plain")).toBe(true);
    expect(isPlainStorageMode("PLAIN")).toBe(true);
    expect(isPlainStorageMode("encrypted")).toBe(false);
    expect(isPlainVault({ version: 1, mode: "plain" })).toBe(true);
    expect(isPlainVault(VAULT)).toBe(false);

    expect(
      payloadHasPlainStorage({
        user: { id: "u1", storage_mode: "plain" },
      }),
    ).toBe(true);
    expect(
      payloadHasPlainStorage({
        vault: { version: 1, mode: "plain" },
      }),
    ).toBe(true);
    expect(
      payloadHasPlainStorage({
        user: { id: "u1", storage_mode: "encrypted" },
        vault: VAULT,
      }),
    ).toBe(false);
    expect(
      payloadHasPlainStorage([{ nested: { mode: "PLAIN", kdf: {} } }]),
    ).toBe(true);
  });

  it("recognizes legacy plain stored sessions", () => {
    expect(
      storedSessionHasLegacyPlain({
        user: { storage_mode: "plain" },
        vault: null,
      }),
    ).toBe(true);
    expect(
      storedSessionHasLegacyPlain({
        user: { storage_mode: "encrypted" },
        vault: { version: 1, mode: "plain" },
      }),
    ).toBe(true);
    expect(
      storedSessionHasLegacyPlain({
        user: { storage_mode: "encrypted" },
        vault: VAULT,
      }),
    ).toBe(false);
  });

  it("maps migration error codes and messages", () => {
    for (const code of [
      "encrypted_required",
      "encrypted_storage_required",
      "plain_mode",
      "plain_mode_unsupported",
      "vault_migration_required",
      "migration_required",
    ]) {
      expect(isPlainStorageCode(code)).toBe(true);
      expect(isPlainStorageError({ code })).toBe(true);
    }
    expect(isPlainStorageCode("drive_not_connected")).toBe(false);
    expect(
      isPlainStorageError({ message: ENCRYPTED_STORAGE_REQUIRED_MESSAGE }),
    ).toBe(true);
  });

  it("builds encrypted-only request fields", () => {
    const fields = encryptedAccountFields(VAULT);
    expect(fields.storage_mode).toBe(ENCRYPTED_STORAGE_MODE);
    expect(fields.vault).toEqual(VAULT);
    expect(fields.vault.mode).toBe("encrypted");
  });
});

describe("legacy plain session refusal", () => {
  it("flags a stored plain user or vault without treating it as a session", () => {
    const { session } = installWindow();
    session.setItem(
      "ppipac.session.v1",
      JSON.stringify({
        token: "legacy-token",
        username: "alice",
        user: {
          id: "u1",
          username: "alice",
          storage_mode: "plain",
          created_at: "2026-01-01T00:00:00Z",
        },
        vault: { version: 1, mode: "plain" },
      }),
    );
    const stored = readStoredSession();
    expect(stored?.legacyPlainStorage).toBe(true);
    expect(stored?.vault).toBeNull();
    expect(stored?.user).toBeUndefined();
    expect(updateStoredSession({ locked: false })).toBeNull();
    // The persisted metadata is preserved for migration guidance.
    expect(session.getItem("ppipac.session.v1")).toContain('"mode":"plain"');
  });

  it("keeps encrypted sessions intact and never persists the legacy flag", () => {
    installWindow();
    writeStoredSession({
      token: "tok",
      username: "alice",
      vault: VAULT,
      user: {
        id: "u1",
        username: "alice",
        storage_mode: "encrypted",
        created_at: "2026-01-01T00:00:00Z",
      },
      legacyPlainStorage: true,
    });
    const stored = readStoredSession();
    expect(stored?.legacyPlainStorage).toBeUndefined();
    expect(stored?.vault?.mode).toBe("encrypted");
  });
});

describe("encrypted chat cache only", () => {
  it("refuses unsealed writes and removes unsealed cached data", () => {
    const { local } = installWindow();
    const key = new Uint8Array(32).fill(8);
    expect(writeStoredChatCache("u1", "secret", null)).toBe(false);
    expect(local.getItem("ppipac.chatCache.v1.u1")).toBeNull();

    local.setItem(
      "ppipac.chatCache.v1.u1",
      JSON.stringify({
        version: 1,
        savedAt: 1,
        encrypted: false,
        data: "legacy plaintext",
      }),
    );
    expect(readStoredChatCache("u1", key)).toBeNull();
    expect(local.getItem("ppipac.chatCache.v1.u1")).toBeNull();

    expect(writeStoredChatCache("u1", "secret", key)).toBe(true);
    expect(local.getItem("ppipac.chatCache.v1.u1")).not.toContain("secret");
    expect(readStoredChatCache("u1", key)).toBe("secret");
    expect(readStoredChatCache("u1", null)).toBeNull();
  });
});
