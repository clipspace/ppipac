import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { authErrorMessage } from "@/components/providers";
import { translate } from "@/lib/i18n";

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

describe("auth error copy for legacy plain storage", () => {
  it.each([
    "encrypted_required",
    "encrypted_storage_required",
    "plain_mode",
    "plain_mode_unsupported",
    "vault_migration_required",
    "migration_required",
  ])("maps server code %s to encrypted-required guidance", (code) => {
    const error = new ApiError(400, code, "server message");
    expect(authErrorMessage(error, t)).toBe(t("auth.encryptedRequired"));
  });

  it("keeps the friendly migration message from the auth provider", () => {
    const error = new Error(t("auth.encryptedRequired"));
    expect(authErrorMessage(error, t)).toBe(t("auth.encryptedRequired"));
  });

  it("still maps an ordinary bad login to the bad-credentials copy", () => {
    expect(
      authErrorMessage(new ApiError(401, "unauthorized", "expired"), t),
    ).toBe(t("auth.badCredentials"));
  });
});
