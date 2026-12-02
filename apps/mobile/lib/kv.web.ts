/**
 * Web fallback for expo-sqlite/kv-store. The SQLite web build needs a wasm
 * worker and cross-origin isolation; the phone is the target, while web is a
 * bundling smoke test. localStorage is fine here and never holds the token.
 */

const prefix = "ppipac.web.";

function storage(): globalThis.Storage | null {
  try {
    return typeof globalThis.localStorage === "undefined"
      ? null
      : globalThis.localStorage;
  } catch {
    return null;
  }
}

export const kv = {
  async getItem(key: string): Promise<string | null> {
    return storage()?.getItem(prefix + key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    storage()?.setItem(prefix + key, value);
  },
  async removeItem(key: string): Promise<void> {
    storage()?.removeItem(prefix + key);
  },
};
