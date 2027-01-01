import { describe, expect, it } from "vitest";

import {
  canSubmitSetup,
  normalizePublicUrl,
  parseMaxUsers,
  registrationGate,
  setupErrorMessage,
  userRole,
  validateSetupForm,
  validateUsername,
  type InstanceResponse,
} from "@/lib/instance";

function instance(overrides: Partial<InstanceResponse> = {}): InstanceResponse {
  return {
    setup_complete: true,
    public_url: "https://chat.example.com",
    max_users: 5,
    user_count: 1,
    registration_open: true,
    version: "0.1.0",
    ...overrides,
  };
}

describe("normalizePublicUrl", () => {
  it("keeps an https origin and drops a trailing slash", () => {
    expect(normalizePublicUrl(" https://chat.example.com/ ")).toEqual({
      ok: true,
      url: "https://chat.example.com",
    });
  });

  it("defaults a bare host to https", () => {
    expect(normalizePublicUrl("chat.example.com")).toEqual({
      ok: true,
      url: "https://chat.example.com",
    });
  });

  it("accepts localhost and an explicit port", () => {
    expect(normalizePublicUrl("http://localhost:8080/")).toEqual({
      ok: true,
      url: "http://localhost:8080",
    });
    expect(normalizePublicUrl("chat.example.com:8080")).toEqual({
      ok: true,
      url: "https://chat.example.com:8080",
    });
  });

  it("accepts a path and an IPv4 address", () => {
    expect(normalizePublicUrl("https://example.com/ppipac/")).toEqual({
      ok: true,
      url: "https://example.com/ppipac",
    });
    expect(normalizePublicUrl("http://192.168.1.10:8080")).toEqual({
      ok: true,
      url: "http://192.168.1.10:8080",
    });
  });

  it("rejects empty, non-http, credentials, and fragments", () => {
    expect(normalizePublicUrl("")).toMatchObject({ ok: false });
    expect(normalizePublicUrl("ftp://example.com")).toMatchObject({ ok: false });
    expect(normalizePublicUrl("javascript:alert(1)")).toMatchObject({
      ok: false,
    });
    expect(normalizePublicUrl("https://user:pass@example.com")).toMatchObject({
      ok: false,
    });
    expect(normalizePublicUrl("https://example.com/?next=1")).toMatchObject({
      ok: false,
    });
    expect(normalizePublicUrl("https://example.com/#top")).toMatchObject({
      ok: false,
    });
  });

  it("rejects a single-label host that is not localhost", () => {
    expect(normalizePublicUrl("chat")).toMatchObject({ ok: false });
  });

  it("accepts an IPv6 literal and keeps a path", () => {
    expect(normalizePublicUrl("http://[::1]:8080")).toEqual({
      ok: true,
      url: "http://[::1]:8080",
    });
    expect(normalizePublicUrl("https://chat.example.com/ppipac")).toEqual({
      ok: true,
      url: "https://chat.example.com/ppipac",
    });
  });
});

describe("validateUsername", () => {
  it("accepts the mobile/web username shape", () => {
    expect(validateUsername("alice")).toBeNull();
    expect(validateUsername(" anna_2 ")).toBeNull();
    expect(validateUsername("dev-team")).toBeNull();
    expect(validateUsername("a".repeat(64))).toBeNull();
  });

  it("rejects short, long and disallowed names", () => {
    for (const name of [
      "ab",
      "a".repeat(65),
      ".alice",
      "alice bob",
      "alice!",
      "anna@home",
    ]) {
      expect(validateUsername(name), name).not.toBeNull();
    }
  });
});

describe("parseMaxUsers", () => {
  it("treats zero and empty input as unlimited", () => {
    expect(parseMaxUsers(0)).toEqual({ ok: true, value: 0 });
    expect(parseMaxUsers("0")).toEqual({ ok: true, value: 0 });
    expect(parseMaxUsers("")).toEqual({ ok: true, value: 0 });
    expect(parseMaxUsers("   ")).toEqual({ ok: true, value: 0 });
  });

  it("accepts positive whole numbers with no 1000 cap", () => {
    expect(parseMaxUsers(1)).toEqual({ ok: true, value: 1 });
    expect(parseMaxUsers("42")).toEqual({ ok: true, value: 42 });
    expect(parseMaxUsers(1000)).toEqual({ ok: true, value: 1000 });
    expect(parseMaxUsers(1001)).toEqual({ ok: true, value: 1001 });
    expect(parseMaxUsers(4_294_967_295)).toEqual({
      ok: true,
      value: 4_294_967_295,
    });
  });

  it("rejects fractional, negative, non-numeric, and oversized values", () => {
    expect(parseMaxUsers("2.5")).toMatchObject({ ok: false });
    expect(parseMaxUsers("many")).toMatchObject({ ok: false });
    expect(parseMaxUsers("-1")).toMatchObject({ ok: false });
    expect(parseMaxUsers(-1)).toMatchObject({ ok: false });
    expect(parseMaxUsers(4_294_967_296)).toMatchObject({ ok: false });
  });
});

describe("registrationGate", () => {
  it("is unknown without an instance", () => {
    expect(registrationGate(null)).toBe("unknown");
    expect(registrationGate(undefined)).toBe("unknown");
  });

  it("asks for setup before an owner exists", () => {
    expect(registrationGate(instance({ setup_complete: false }))).toBe(
      "setup_required",
    );
  });

  it("follows the server's registration flag", () => {
    expect(registrationGate(instance({ registration_open: false }))).toBe(
      "closed",
    );
    expect(registrationGate(instance())).toBe("open");
  });

  it("closes when the count has reached the limit", () => {
    expect(
      registrationGate(instance({ max_users: 3, user_count: 3 })),
    ).toBe("closed");
    expect(
      registrationGate(instance({ max_users: 3, user_count: 4 })),
    ).toBe("closed");
  });

  it("stays open when max_users is 0 (unlimited)", () => {
    expect(
      registrationGate(
        instance({ max_users: 0, user_count: 100, registration_open: true }),
      ),
    ).toBe("open");
    expect(
      registrationGate(
        instance({ max_users: 0, user_count: 3, registration_open: true }),
      ),
    ).toBe("open");
  });
});

describe("canSubmitSetup", () => {
  const base = {
    pending: false,
    publicUrl: "https://chat.example.com",
    maxUsers: "",
    username: "owner",
    password: "password123",
    passwordConfirm: "password123",
  };

  it("enables submit with an empty or zero unlimited limit", () => {
    expect(canSubmitSetup(base)).toBe(true);
    expect(canSubmitSetup({ ...base, maxUsers: "0" })).toBe(true);
    expect(canSubmitSetup({ ...base, maxUsers: undefined })).toBe(true);
  });

  it("stays disabled while pending or required fields are empty", () => {
    expect(canSubmitSetup({ ...base, pending: true })).toBe(false);
    expect(canSubmitSetup({ ...base, publicUrl: " " })).toBe(false);
    expect(canSubmitSetup({ ...base, username: "" })).toBe(false);
    expect(canSubmitSetup({ ...base, password: "" })).toBe(false);
    expect(canSubmitSetup({ ...base, passwordConfirm: "" })).toBe(false);
  });
});

describe("userRole", () => {
  const base = {
    id: "usr_1",
    username: "alice",
    storage_mode: "encrypted" as const,
    created_at: "2026-01-01T00:00:00Z",
  };

  it("reads a present role", () => {
    expect(userRole({ ...base, role: "owner" })).toBe("owner");
    expect(userRole({ ...base, role: "user" })).toBe("user");
  });

  it("treats a missing or unknown role as no role", () => {
    expect(userRole(base)).toBeNull();
    expect(userRole({ ...base, role: "admin" })).toBeNull();
    expect(userRole(null)).toBeNull();
  });
});

describe("validateSetupForm", () => {
  const base = {
    publicUrl: "https://chat.example.com",
    maxUsers: "5",
    username: "owner",
    password: "password123",
    passwordConfirm: "password123",
  };

  it("accepts a valid encrypted setup", () => {
    expect(validateSetupForm(base)).toBeNull();
  });

  it("accepts unlimited setup with an empty or zero limit", () => {
    expect(validateSetupForm({ ...base, maxUsers: "" })).toBeNull();
    expect(validateSetupForm({ ...base, maxUsers: "0" })).toBeNull();
    expect(validateSetupForm({ ...base, maxUsers: "1001" })).toBeNull();
  });

  it("accepts a valid encrypted setup with a long PIN", () => {
    expect(
      validateSetupForm({
        ...base,
        pin: "correct horse battery",
        pinConfirm: "correct horse battery",
      }),
    ).toBeNull();
  });

  it("reports the first field in form order", () => {
    expect(validateSetupForm({ ...base, publicUrl: "" })).toMatchObject({
      field: "publicUrl",
    });
    expect(validateSetupForm({ ...base, maxUsers: "many" })).toMatchObject({
      field: "maxUsers",
    });
    expect(validateSetupForm({ ...base, username: "ab" })).toMatchObject({
      field: "username",
    });
    expect(validateSetupForm({ ...base, password: "short" })).toMatchObject({
      field: "password",
    });
    expect(
      validateSetupForm({ ...base, passwordConfirm: "different" }),
    ).toMatchObject({ field: "passwordConfirm" });
  });

  it("has no plain mode field", () => {
    expect("mode" in base).toBe(false);
  });

  it("still validates a PIN when one is supplied", () => {
    expect(
      validateSetupForm({
        ...base,
        pin: "123",
        pinConfirm: "123",
      }),
    ).toMatchObject({ field: "pin" });

    expect(
      validateSetupForm({
        ...base,
        pin: "correct horse battery",
        pinConfirm: "something else",
      }),
    ).toMatchObject({ field: "pinConfirm" });
  });
});

describe("setupErrorMessage", () => {
  it("explains the expected 409 race and falls back honestly", () => {
    expect(setupErrorMessage({ status: 409 })).toContain("already set up");
    expect(setupErrorMessage({ code: "conflict" })).toContain("already set up");
    expect(setupErrorMessage(new Error("boom"))).toBe("boom");
    expect(setupErrorMessage({})).toContain("could not be set up");
  });

  it("maps encrypted-required and legacy plain errors to migration guidance", () => {
    for (const code of [
      "encrypted_required",
      "plain_mode",
      "plain_mode_unsupported",
      "vault_migration_required",
    ]) {
      expect(setupErrorMessage({ status: 400, code })).toBe(
        "Encrypted storage is required. This account still uses legacy plain storage; migrate it, then sign in again.",
      );
    }
  });
});
