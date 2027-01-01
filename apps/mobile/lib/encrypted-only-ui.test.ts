import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const root = decodeURIComponent(new URL("../", import.meta.url).pathname);
const read = (path: string) => readFileSync(`${root}${path}`, "utf8");

describe("encrypted-only account UI", () => {
  it("never offers a plain storage choice on registration", () => {
    const register = read("app/(auth)/register.tsx");
    expect(register).not.toContain("Segmented");
    expect(register).not.toContain("plain");
    expect(register).not.toContain("storage_mode");
    expect(register).not.toContain("noEncryptionAtRest");
    expect(register).toContain("auth.registerAccount({ username, password })");
  });

  it("sends only encrypted storage requests from auth", () => {
    const auth = read("lib/auth.tsx");
    expect(auth).not.toContain('mode: "plain"');
    expect(auth).not.toContain("storage_mode: input.mode");
    expect(auth).not.toContain("input.mode");
    expect(auth).toContain('storage_mode: "encrypted"');
    expect(auth).toContain("auth.plainMigrationRequired");
  });

  it("has no plain-mode labels or warning prose in the storage surfaces", () => {
    for (const path of [
      "components/status-sheet.tsx",
      "components/details-sheet.tsx",
      "components/settings/account-section.tsx",
      "components/settings/drive-backup-section.tsx",
      "components/drive-backup-card.tsx",
      "components/drive-restore-provider.tsx",
    ]) {
      const source = read(path);
      expect(source, path).not.toMatch(/plainStorage|vaultPlain|plainBody|plainTitle|plainWarning|plainNotice|isPlainModeError/);
    }
  });
});
