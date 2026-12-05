import { describe, expect, it } from "vitest";

import {
  compareVersions,
  parseUpdateManifest,
  selectUpdate,
} from "./update-manifest";

const manifest = {
  version: "0.2.1",
  versionCode: 4,
  apk_url: "https://ppipac.example/downloads/app.apk",
  sha256: "abc",
  notes: "Saved messages",
};

describe("parseUpdateManifest", () => {
  it("keeps the fields the auto-updater needs", () => {
    expect(parseUpdateManifest(manifest)).toEqual({
      version: "0.2.1",
      versionCode: 4,
      apk_url: "https://ppipac.example/downloads/app.apk",
      sha256: "abc",
      notes: "Saved messages",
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
