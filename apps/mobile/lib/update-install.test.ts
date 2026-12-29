import { describe, expect, it } from "vitest";

import {
  browserFallbackUrl,
  checksumFailureCopy,
  chooseUpdatePath,
  downloadProgressLabel,
  failureFrom,
  installPermissionState,
  safeApkFileVersion,
  updateFailureLine,
  UpdateFailureError,
  verifyApkSha256,
  type UpdatePathInput,
} from "./update-install";
import { downloadProgress } from "./update-progress";
import type { MobileUpdate } from "./update-manifest";

const sha = "a".repeat(64);
const other = "b".repeat(64);

const APK: MobileUpdate = {
  version: "0.7.0",
  versionCode: 57,
  apk_url: "https://ppipac.example/downloads/app.apk",
  sha256: sha,
  required: true,
};

function pathInput(overrides: Partial<UpdatePathInput> = {}): UpdatePathInput {
  return {
    platform: "android",
    otaAvailable: true,
    otaPending: false,
    otaFailed: false,
    apk: null,
    currentCode: 56,
    currentVersion: "0.6.27",
    ...overrides,
  };
}

describe("chooseUpdatePath", () => {
  it("keeps OTA first while a bundle is pending or available", () => {
    expect(chooseUpdatePath(pathInput({ otaPending: true }))).toEqual({
      route: "ota",
      reason: "ota-pending",
    });
    expect(chooseUpdatePath(pathInput({ otaAvailable: true }))).toEqual({
      route: "ota",
      reason: "ota-available",
    });
  });

  it("takes the APK for a newer versionCode", () => {
    const decision = chooseUpdatePath(pathInput({ apk: APK }));
    expect(decision).toEqual({
      route: "apk",
      reason: "apk-newer",
      apk: APK,
      reinstall: false,
    });
  });

  it("never auto-prompts a same-build APK reinstall after an OTA failure", () => {
    const same = { ...APK, version: "0.6.27", versionCode: 56 };
    expect(
      chooseUpdatePath(pathInput({ otaFailed: true, apk: same })),
    ).toEqual({ route: "none", reason: "same-build" });
    expect(
      chooseUpdatePath(pathInput({ otaFailed: true, apk: same, otaAvailable: false })),
    ).toEqual({ route: "none", reason: "same-build" });
  });

  it("allows a same-build reinstall only for an explicit repair path", () => {
    const same = { ...APK, version: "0.6.27", versionCode: 56 };
    expect(
      chooseUpdatePath(
        pathInput({
          otaFailed: true,
          apk: same,
          allowSameBuildReinstall: true,
        }),
      ),
    ).toEqual({
      route: "apk",
      reason: "ota-fallback",
      apk: same,
      reinstall: true,
    });
  });

  it("still falls back to a strictly newer APK after an OTA failure", () => {
    expect(
      chooseUpdatePath(pathInput({ otaFailed: true, apk: APK })),
    ).toEqual({
      route: "apk",
      reason: "ota-fallback",
      apk: APK,
      reinstall: false,
    });
  });

  it("never offers an older APK or an unsupported platform", () => {
    expect(
      chooseUpdatePath(
        pathInput({
          otaFailed: true,
          apk: { ...APK, version: "0.6.20", versionCode: 50 },
        }),
      ),
    ).toEqual({ route: "none", reason: "apk-too-old" });
    expect(
      chooseUpdatePath(
        pathInput({ platform: "ios", apk: APK, otaFailed: true }),
      ),
    ).toEqual({ route: "none", reason: "unsupported" });
    expect(chooseUpdatePath(pathInput({ otaFailed: true }))).toEqual({
      route: "none",
      reason: "no-apk-feed",
    });
  });

  it("reports up to date when there is no OTA path and no newer APK", () => {
    expect(
      chooseUpdatePath(
        pathInput({
          otaAvailable: false,
          apk: { ...APK, version: "0.6.27", versionCode: 56 },
        }),
      ),
    ).toEqual({ route: "none", reason: "up-to-date" });
  });
});

describe("verifyApkSha256", () => {
  it("accepts matching digests regardless of case and whitespace", () => {
    expect(verifyApkSha256(`  ${sha.toUpperCase()} `, sha)).toEqual({
      ok: true,
      sha256: sha,
    });
  });

  it("rejects a mismatch", () => {
    const verdict = verifyApkSha256(sha, other);
    expect(verdict).toEqual({
      ok: false,
      reason: "mismatch",
      expected: sha,
      actual: other,
    });
    if (!verdict.ok) {
      expect(checksumFailureCopy(verdict)).toMatch(/does not match/i);
    }
  });

  it("refuses missing or malformed checksums instead of installing blind", () => {
    expect(verifyApkSha256(undefined, sha)).toMatchObject({
      ok: false,
      reason: "missing-expected",
    });
    expect(verifyApkSha256("abc", "abc")).toMatchObject({
      ok: false,
      reason: "invalid-expected",
    });
    expect(verifyApkSha256(sha, null)).toMatchObject({
      ok: false,
      reason: "missing-actual",
    });
    expect(verifyApkSha256(sha, "not-hex")).toMatchObject({
      ok: false,
      reason: "invalid-actual",
    });
  });
});

describe("installPermissionState", () => {
  it("maps Android 8+ unknown-sources permission states", () => {
    expect(
      installPermissionState({
        platform: "android",
        sdkInt: 34,
        canRequestPackageInstalls: true,
      }),
    ).toBe("granted");
    expect(
      installPermissionState({
        platform: "android",
        sdkInt: 34,
        canRequestPackageInstalls: false,
      }),
    ).toBe("denied");
    expect(
      installPermissionState({
        platform: "android",
        sdkInt: 34,
        canRequestPackageInstalls: null,
      }),
    ).toBe("unknown");
  });

  it("does not ask on pre-Android 8 or other platforms", () => {
    expect(
      installPermissionState({
        platform: "android",
        sdkInt: 25,
        canRequestPackageInstalls: false,
      }),
    ).toBe("not-needed");
    expect(
      installPermissionState({
        platform: "ios",
        sdkInt: 34,
        canRequestPackageInstalls: false,
      }),
    ).toBe("not-needed");
  });
});

describe("failure copy and download formatting", () => {
  it("names the exact failing stage with its reason", () => {
    expect(updateFailureLine({ stage: "checksum", reason: "mismatch" })).toBe(
      "Checksum failed: mismatch",
    );
    expect(updateFailureLine({ stage: "installer", reason: "no activity" })).toBe(
      "Installer failed: no activity",
    );
    const typed = new UpdateFailureError("download", "server answered 500");
    expect(failureFrom(typed, "manifest", "fallback")).toEqual({
      stage: "download",
      reason: "server answered 500",
    });
    expect(failureFrom(new Error("offline"), "manifest", "fallback")).toEqual({
      stage: "manifest",
      reason: "offline",
    });
    expect(failureFrom(null, "installer", "fallback")).toEqual({
      stage: "installer",
      reason: "fallback",
    });
  });

  it("formats progress and resolves the last-resort browser URL", () => {
    expect(
      downloadProgressLabel(downloadProgress(20 * 1024 * 1024, 40 * 1024 * 1024)),
    ).toBe("50% · 20 MB of 40 MB");
    expect(downloadProgressLabel(downloadProgress(0, 0))).toBe("Downloading…");
    expect(browserFallbackUrl("https://ppipac.example/")).toBe(
      "https://ppipac.example/dl",
    );
    expect(browserFallbackUrl("  ")).toBeNull();
    expect(browserFallbackUrl(null)).toBeNull();
  });

  it("sanitizes manifest version strings before using them as a filename", () => {
    expect(safeApkFileVersion("0.6.27")).toBe("0.6.27");
    expect(safeApkFileVersion("../../../files/secret")).toBe(
      "_.._.._files_secret",
    );
    expect(safeApkFileVersion("  ...  ")).toBe("update");
    expect(safeApkFileVersion("a/b\\c d")).toBe("a_b_c_d");
  });
});
