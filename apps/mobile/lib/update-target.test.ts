import { describe, expect, it } from "vitest";

import { shouldSelfUpdate, type BuildTargetFacts } from "./update-target";

const release: BuildTargetFacts = {
  platform: "android",
  dev: false,
  applicationId: "dev.ppipac.mobile",
};

describe("shouldSelfUpdate", () => {
  it("lets a production Android APK replace itself", () => {
    expect(shouldSelfUpdate(release)).toBe(true);
  });

  it("never runs on iOS, web or an unknown platform", () => {
    expect(shouldSelfUpdate({ ...release, platform: "ios" })).toBe(false);
    expect(shouldSelfUpdate({ ...release, platform: "web" })).toBe(false);
    expect(shouldSelfUpdate({ ...release, platform: "" })).toBe(false);
  });

  it("skips Metro dev builds so the bundle is not clobbered", () => {
    expect(shouldSelfUpdate({ ...release, dev: true })).toBe(false);
  });

  it("still updates when __DEV__ is missing but the package id is real", () => {
    // A release bundle should define __DEV__ = false, but a missing global
    // must not silently disable updates the way executionEnvironment did.
    expect(shouldSelfUpdate({ ...release, dev: undefined })).toBe(true);
  });

  it("skips Expo Go and builds with no package id", () => {
    expect(
      shouldSelfUpdate({ ...release, applicationId: "host.exp.exponent" }),
    ).toBe(false);
    expect(shouldSelfUpdate({ ...release, applicationId: "  " })).toBe(false);
    expect(shouldSelfUpdate({ ...release, applicationId: null })).toBe(false);
  });
});
