import { describe, expect, it } from "vitest";

import {
  compareVersions,
  parseUpdateManifest,
  resolveApkUrl,
  selectUpdate,
} from "./update-manifest";

const manifest = {
  version: "0.2.1",
  versionCode: 4,
  apk_url: "https://ppipac.example/downloads/app.apk",
  sha256: "abc",
  notes: "Saved messages",
  required: true,
};

describe("parseUpdateManifest", () => {
  it("keeps the fields the auto-updater needs", () => {
    expect(parseUpdateManifest(manifest)).toEqual({
      version: "0.2.1",
      versionCode: 4,
      apk_url: "https://ppipac.example/downloads/app.apk",
      sha256: "abc",
      notes: "Saved messages",
      required: true,
    });
  });

  it("rejects malformed or non-http manifests", () => {
    expect(parseUpdateManifest(null)).toBeNull();
    expect(parseUpdateManifest("nope")).toBeNull();
    expect(parseUpdateManifest({ version: "", apk_url: manifest.apk_url })).toBeNull();
    expect(parseUpdateManifest({ version: "1.0.0" })).toBeNull();
    expect(
      parseUpdateManifest({ version: "1.0.0", apk_url: "file:///tmp/app.apk" }),
    ).toBeNull();
    expect(
      parseUpdateManifest({ version: "1.0.0", apk_url: "//evil.example/app.apk" }),
    ).toBeNull();
  });

  it("accepts a same-origin path for the APK", () => {
    const parsed = parseUpdateManifest({
      version: "0.3.0",
      versionCode: 6,
      apk_url: "/downloads/app.apk",
    });
    expect(parsed?.apk_url).toBe("/downloads/app.apk");
  });

  it("only makes an update optional when the manifest says so", () => {
    // Silence is mandatory: every release before the flag existed blocked the
    // app, and a truncated manifest must not downgrade to "Later".
    expect(
      parseUpdateManifest({
        version: "0.4.13",
        versionCode: 22,
        apk_url: "/downloads/app.apk",
      })?.required,
    ).toBe(true);
    expect(
      parseUpdateManifest({
        version: "0.4.13",
        versionCode: 22,
        apk_url: "/downloads/app.apk",
        required: false,
      })?.required,
    ).toBe(false);
    // Cheap drift protection: only a real boolean turns the block off.
    expect(
      parseUpdateManifest({
        version: "0.4.13",
        versionCode: 22,
        apk_url: "/downloads/app.apk",
        required: "false",
      })?.required,
    ).toBe(true);
    expect(
      parseUpdateManifest({
        version: "0.4.13",
        versionCode: 22,
        apk_url: "/downloads/app.apk",
        mandatory: false,
      })?.required,
    ).toBe(false);
  });

  it("treats a missing versionCode as 0 instead of NaN", () => {
    const parsed = parseUpdateManifest({
      version: "1.2.3",
      apk_url: manifest.apk_url,
      versionCode: "not a number",
    });
    expect(parsed?.versionCode).toBe(0);
  });
});

describe("resolveApkUrl", () => {
  it("resolves relative paths against the server that served the manifest", () => {
    expect(
      resolveApkUrl("/downloads/app.apk", "http://192.168.1.10:8080/"),
    ).toBe("http://192.168.1.10:8080/downloads/app.apk");
    expect(
      resolveApkUrl("/downloads/app.apk", "https://ppipac.example"),
    ).toBe("https://ppipac.example/downloads/app.apk");
  });

  it("keeps absolute URLs from older manifests", () => {
    expect(
      resolveApkUrl(
        "https://ppipac.example/downloads/app.apk",
        "http://10.0.0.2:8080",
      ),
    ).toBe("https://ppipac.example/downloads/app.apk");
  });
});

describe("selectUpdate", () => {
  it("prefers versionCode over the semantic version", () => {
    // A build with a higher code but an older-looking name still wins.
    expect(
      selectUpdate(
        { ...manifest, version: "0.1.9", versionCode: 9 },
        { currentCode: 4, currentVersion: "0.2.1" },
      )?.versionCode,
    ).toBe(9);
    expect(
      selectUpdate(manifest, { currentCode: 4, currentVersion: "0.1.0" }),
    ).toBeNull();
  });

  it("falls back to the semantic version when the code is unknown", () => {
    expect(
      selectUpdate(manifest, { currentCode: 0, currentVersion: "0.2.0" })?.version,
    ).toBe("0.2.1");
    expect(
      selectUpdate(manifest, { currentCode: 0, currentVersion: "0.2.1" }),
    ).toBeNull();
  });

  it("never offers an older or identical manifest", () => {
    expect(
      selectUpdate(
        { ...manifest, version: "0.2.0", versionCode: 3 },
        { currentCode: 4, currentVersion: "0.2.1" },
      ),
    ).toBeNull();
    expect(selectUpdate(null, { currentCode: 4, currentVersion: "0.2.1" })).toBeNull();
  });
});

describe("compareVersions", () => {
  it("compares numeric parts and tolerates different lengths", () => {
    expect(compareVersions("0.2.1", "0.2.0")).toBe(1);
    expect(compareVersions("0.2", "0.2.0")).toBe(0);
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0-beta", "1.0.0")).toBe(0);
  });
});
