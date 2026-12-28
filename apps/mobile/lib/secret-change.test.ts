import { describe, expect, it } from "vitest";

import { isWrongCurrentSecret, secretFormError } from "./secret-change";

describe("secret change form", () => {
  it("checks the length for each kind and then the repeated entry", () => {
    expect(secretFormError("password", "1234567", "1234567")).toBe("secret.tooShort");
    expect(secretFormError("pin", "12345", "12345")).toBe("secret.tooShort");
    expect(secretFormError("pin", "123456", "123457")).toBe("secret.mismatch");
    expect(secretFormError("password", "12345678", "12345678")).toBeNull();
  });

  it("recognises a wrong current secret from the vault or the server", () => {
    expect(isWrongCurrentSecret({ code: "wrong_pin" })).toBe(true);
    expect(isWrongCurrentSecret({ code: "wrong_password" })).toBe(true);
    expect(isWrongCurrentSecret(new Error("offline"))).toBe(false);
    expect(isWrongCurrentSecret(null)).toBe(false);
  });
});
