import { describe, expect, it } from "vitest";

import {
  isTransientUpdateNetworkError,
  shouldShowBlockingUpdateError,
} from "./update-fallback";
import { UpdateFailureError } from "./update-install";

describe("isTransientUpdateNetworkError", () => {
  it("treats wrapped DNS/offline/fetch errors as transient", () => {
    for (const message of [
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: Unable to resolve host \"ppipac.solta.tech\": No address associated with hostname.",
      "java.net.UnknownHostException: Unable to resolve host \"ppipac.solta.tech\"",
      "fetch failed: java.net.UnknownHostException: ppipac.solta.tech",
      "TypeError: Network request failed",
      "Failed to download remote update",
      "The device is offline",
    ]) {
      expect(isTransientUpdateNetworkError(message)).toBe(true);
      expect(isTransientUpdateNetworkError(new Error(message))).toBe(true);
      expect(
        isTransientUpdateNetworkError(new UpdateFailureError("manifest", message)),
      ).toBe(true);
    }
  });

  it("does not classify real update failures as transient", () => {
    for (const failure of [
      new UpdateFailureError("checksum", "Checksum mismatch for the APK."),
      new UpdateFailureError("apply", "Android refused to reload the update."),
      new UpdateFailureError("installer", "No activity found to open installer."),
      new Error("The update server answered 404."),
    ]) {
      expect(isTransientUpdateNetworkError(failure)).toBe(false);
    }
  });
});

describe("shouldShowBlockingUpdateError", () => {
  it("never blocks on a transient DNS/offline failure", () => {
    expect(
      shouldShowBlockingUpdateError({
        stage: "manifest",
        reason:
          "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: Unable to resolve host \"ppipac.solta.tech\"",
      }),
    ).toBe(false);
    expect(
      shouldShowBlockingUpdateError({
        stage: "download",
        reason: "fetch failed: java.net.UnknownHostException",
        required: true,
      }),
    ).toBe(false);
    expect(
      shouldShowBlockingUpdateError({
        stage: "manifest",
        reason: "TypeError: Network request failed",
        manual: true,
      }),
    ).toBe(false);
  });

  it("keeps real automatic failures visible (checksum/apply/installer)", () => {
    expect(
      shouldShowBlockingUpdateError({
        stage: "checksum",
        reason: "Checksum mismatch for the APK.",
      }),
    ).toBe(true);
    expect(
      shouldShowBlockingUpdateError({
        stage: "apply",
        reason: "Android refused to reload the downloaded update.",
      }),
    ).toBe(true);
    expect(
      shouldShowBlockingUpdateError({
        stage: "installer",
        reason: "No activity found to open installer.",
      }),
    ).toBe(true);
  });

  it("shows required updates but keeps manual failures inline", () => {
    expect(
      shouldShowBlockingUpdateError({
        stage: "apply",
        reason: "Android refused to reload the downloaded update.",
        required: true,
        manual: true,
      }),
    ).toBe(true);
    expect(
      shouldShowBlockingUpdateError({
        stage: "manifest",
        reason: "The update server answered 500.",
        manual: true,
      }),
    ).toBe(false);
    expect(
      shouldShowBlockingUpdateError({
        stage: "manifest",
        reason: "The update server answered 500.",
      }),
    ).toBe(true);
  });
});
