import { describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

vi.mock("expo-local-authentication", () => ({
  getEnrolledLevelAsync: vi.fn(),
  supportedAuthenticationTypesAsync: vi.fn(),
  SecurityLevel: { NONE: 0 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: store.getItemAsync,
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock("@ppipac/client-core", () => ({
  DEK_BYTES: 32,
  base64ToBytes: vi.fn(),
  bytesToBase64: vi.fn(),
  kdfNeedsRefresh: vi.fn(() => false),
  unwrapDekWithPin: vi.fn(),
  verifyDek: vi.fn(() => true),
  wrapDekForPin: vi.fn(),
  zeroize: vi.fn(),
}));

import { isCancel, openQuickBio, QuickUnlockError } from "./quick-unlock";

describe("isCancel", () => {
  it("recognizes native cancel and dismiss wording", () => {
    expect(isCancel(new Error("User canceled the authentication"))).toBe(true);
    expect(isCancel(new Error("User canceled the operation."))).toBe(true);
    expect(isCancel(new Error("Authentication was dismissed"))).toBe(true);
  });

  it("recognizes Android BiometricPrompt.ERROR_CANCELED (code 5)", () => {
    expect(
      isCancel(
        new Error(
          "Could not authenticate the user: Unknown error (code: 5). ",
        ),
      ),
    ).toBe(true);
    expect(isCancel(Object.assign(new Error("no"), { code: 5 }))).toBe(true);
    expect(isCancel({ code: "5" })).toBe(true);
    expect(isCancel({ code: "ERROR_CANCELED" })).toBe(true);
    expect(isCancel({ code: "ERR_5" })).toBe(true);
  });

  it("does not turn unrelated failures into a cancel", () => {
    expect(isCancel(new Error("Unknown error (code: 7). "))).toBe(false);
    expect(isCancel(new Error("No biometrics enrolled"))).toBe(false);
    expect(isCancel({ code: "ERR_AUTHENTICATION" })).toBe(false);
    expect(isCancel(null)).toBe(false);
  });
});

describe("openQuickBio cancel mapping", () => {
  it("turns ERROR_CANCELED into a quiet canceled outcome", async () => {
    store.getItemAsync.mockRejectedValueOnce(
      new Error("Could not authenticate the user: Unknown error (code: 5). "),
    );

    const error = await openQuickBio("alice", {} as never).catch(
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(QuickUnlockError);
    expect((error as QuickUnlockError).code).toBe("canceled");
  });
});
