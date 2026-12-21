import { describe, expect, it } from "vitest";

import {
  buildExpoClient,
  manifestId,
  routeContextKey,
  validateBundleStrings,
  validateExpoClient,
} from "../scripts/ota-manifest.mjs";

const bundle = { hash: "bundle-hash-1" };
const assets = [{ hash: "asset-b" }, { hash: "asset-a" }];

describe("manifestId", () => {
  it("is identical for a byte-identical republish", () => {
    expect(manifestId({ launchAsset: bundle, assets })).toBe(
      manifestId({ launchAsset: { hash: "bundle-hash-1" }, assets: [...assets].reverse() }),
    );
  });

  it("changes when the launch bundle changes", () => {
    expect(manifestId({ launchAsset: bundle, assets })).not.toBe(
      manifestId({ launchAsset: { hash: "bundle-hash-2" }, assets }),
    );
  });

  it("changes when an asset changes", () => {
    expect(manifestId({ launchAsset: bundle, assets })).not.toBe(
      manifestId({ launchAsset: bundle, assets: [{ hash: "asset-b" }, { hash: "asset-c" }] }),
    );
  });

  it("is a UUID-shaped update id", () => {
    expect(manifestId({ launchAsset: bundle, assets })).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("routeContextKey", () => {
  it("prefixes app-relative route paths with ./ and normalizes separators", () => {
    expect(routeContextKey("(app)/experimental/instagram.tsx")).toBe(
      "./(app)/experimental/instagram.tsx",
    );
    expect(routeContextKey("(app)\\settings.tsx")).toBe("./(app)/settings.tsx");
  });
});

describe("validateBundleStrings", () => {
  const requiredRoutes = ["./(app)/experimental/instagram.tsx", "./(app)/settings.tsx"];
  const requiredMarkers = ["InstagramReelsView", "https://wa.me/"];
  const bundleText = [
    "./(app)/experimental/instagram.tsx",
    "./(app)/settings.tsx",
    "InstagramReelsView",
    "https://wa.me/",
  ].join("\n");

  it("passes when every route and feature marker is present", () => {
    expect(
      validateBundleStrings({
        requiredRoutes,
        requiredMarkers,
        contains: (needle) => bundleText.includes(needle),
      }),
    ).toEqual({ routes: 2, markers: 2 });
  });

  it("throws naming the missing route", () => {
    const stale = bundleText.replace("./(app)/experimental/instagram.tsx", "");
    expect(() =>
      validateBundleStrings({
        requiredRoutes,
        requiredMarkers,
        contains: (needle) => stale.includes(needle),
      }),
    ).toThrow(/missing routes: \.\/\(app\)\/experimental\/instagram\.tsx/);
  });

  it("throws naming the missing feature marker", () => {
    const stale = bundleText.replace("https://wa.me/", "");
    expect(() =>
      validateBundleStrings({
        requiredRoutes,
        requiredMarkers,
        contains: (needle) => stale.includes(needle),
      }),
    ).toThrow(/missing feature markers: https:\/\/wa\.me\//);
  });
});

const appConfig = {
  name: "ppipac",
  slug: "ppipac",
  version: "0.6.28",
  sdkVersion: "58.0.0",
  runtimeVersion: "0.6.0",
  scheme: "ppipac",
  orientation: "portrait",
  platforms: ["ios", "android", "web"],
  android: {
    package: "dev.ppipac.mobile",
    versionCode: 57,
    permissions: ["android.permission.READ_CONTACTS"],
    blockedPermissions: ["android.permission.WRITE_CONTACTS"],
    googleServicesFile: "./google-services.json",
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: "dev.ppipac.mobile",
  },
  extra: { secret: "should-not-be-copied", token: "abc123" },
  plugins: ["expo-router"],
};

describe("buildExpoClient", () => {
  it("carries scheme and platform identifiers needed for deep linking", () => {
    expect(buildExpoClient(appConfig)).toEqual({
      name: "ppipac",
      slug: "ppipac",
      version: "0.6.28",
      sdkVersion: "58.0.0",
      runtimeVersion: "0.6.0",
      scheme: "ppipac",
      orientation: "portrait",
      platforms: ["ios", "android", "web"],
      android: {
        package: "dev.ppipac.mobile",
        versionCode: 57,
        permissions: ["android.permission.READ_CONTACTS"],
        blockedPermissions: ["android.permission.WRITE_CONTACTS"],
      },
      ios: { supportsTablet: true, bundleIdentifier: "dev.ppipac.mobile" },
    });
  });

  it("drops extra values and local file paths from the manifest", () => {
    const serialized = JSON.stringify(buildExpoClient(appConfig));
    expect(serialized).not.toContain("should-not-be-copied");
    expect(serialized).not.toContain("abc123");
    expect(serialized).not.toContain("google-services.json");
  });
});

describe("validateExpoClient", () => {
  it("accepts a manifest built from the matching config", () => {
    expect(() =>
      validateExpoClient(appConfig, buildExpoClient(appConfig)),
    ).not.toThrow();
  });

  it("throws when the scheme is missing from the manifest", () => {
    const expoClient = { ...buildExpoClient(appConfig) };
    delete expoClient.scheme;
    expect(() => validateExpoClient(appConfig, expoClient)).toThrow(
      /expoClient\.scheme.*does not match app config scheme/,
    );
  });

  it("throws when the scheme differs from the config", () => {
    expect(() =>
      validateExpoClient(appConfig, {
        ...buildExpoClient(appConfig),
        scheme: "other",
      }),
    ).toThrow(/does not match app config scheme/);
  });

  it("throws when android.package or ios.bundleIdentifier differs", () => {
    expect(() =>
      validateExpoClient(appConfig, {
        ...buildExpoClient(appConfig),
        android: { package: "dev.other" },
      }),
    ).toThrow(/android\.package/);
    expect(() =>
      validateExpoClient(appConfig, {
        ...buildExpoClient(appConfig),
        ios: { bundleIdentifier: "dev.other" },
      }),
    ).toThrow(/ios\.bundleIdentifier/);
  });

  it("accepts an array scheme when it matches the config", () => {
    const config = { ...appConfig, scheme: ["ppipac", "pp"] };
    expect(() =>
      validateExpoClient(config, buildExpoClient(config)),
    ).not.toThrow();
  });
});
