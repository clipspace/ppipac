import { describe, expect, it } from "vitest";
import { ApiError } from "@ppipac/client-core";

import {
  REQUIRED_STORAGE_MODE,
  isEncryptedStorageMode,
  isLegacyStorageError,
} from "./storage-mode";

describe("encrypted-only storage mode", () => {
  it("only accepts encrypted and treats legacy plain or unknown as unsupported", () => {
    expect(REQUIRED_STORAGE_MODE).toBe("encrypted");
    expect(isEncryptedStorageMode("encrypted")).toBe(true);
    expect(isEncryptedStorageMode("plain")).toBe(false);
    expect(isEncryptedStorageMode("")).toBe(false);
    expect(isEncryptedStorageMode(null)).toBe(false);
    expect(isEncryptedStorageMode(undefined)).toBe(false);
  });

  it("recognizes new and legacy server storage errors", () => {
    for (const code of [
      "encrypted_required",
      "plain_mode",
      "plain_mode_unsupported",
      "storage_mode_unsupported",
    ]) {
      expect(
        isLegacyStorageError(new ApiError(400, code, "nope")),
        code,
      ).toBe(true);
      expect(
        isLegacyStorageError(new ApiError(400, ` ${code.toUpperCase()} `, "nope")),
        code,
      ).toBe(true);
    }
    expect(isLegacyStorageError(new ApiError(400, "bad_request", "x"))).toBe(
      false,
    );
    expect(isLegacyStorageError(new Error("plain_mode_unsupported"))).toBe(false);
  });
});
