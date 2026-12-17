import { describe, expect, it } from "vitest";

import {
  backgroundDeadline,
  backgroundReadyId,
  hasDownloadBudget,
  planBackgroundUpdate,
  type BackgroundPlanInput,
} from "./update-background";
import type { MobileUpdate } from "./update-manifest";

const UPDATE: MobileUpdate = {
  version: "0.6.7",
  versionCode: 38,
  apk_url: "https://ppipac.example/downloads/app.apk",
  sha256: " ABC123 ",
  required: false,
};

function input(
  overrides: Partial<BackgroundPlanInput> = {},
): BackgroundPlanInput {
  return {
    update: UPDATE,
    currentCode: 37,
    autoUpdate: true,
    network: "wifi",
    modulesAvailable: true,
    notificationsPermitted: true,
    partial: null,
    ready: false,
    ...overrides,
  };
}

describe("the background plan", () => {
  it("downloads a newer release from zero", () => {
    expect(planBackgroundUpdate(input())).toEqual({
      kind: "download",
      offset: 0,
      total: 0,
    });
  });

  it("resumes from the offset already on disk", () => {
    expect(
      planBackgroundUpdate(
        input({ partial: { written: 18_000_000, total: 40_000_000 } }),
      ),
    ).toEqual({ kind: "download", offset: 18_000_000, total: 40_000_000 });
  });

  it("keeps an offset whose total is still unknown", () => {
    expect(
      planBackgroundUpdate(input({ partial: { written: 18_000_000, total: 0 } })),
    ).toEqual({ kind: "download", offset: 18_000_000, total: 0 });
  });

  it("verifies a complete partial instead of downloading it again", () => {
    expect(
      planBackgroundUpdate(
        input({ partial: { written: 40_000_000, total: 40_000_000 } }),
      ),
    ).toEqual({ kind: "verify", written: 40_000_000, total: 40_000_000 });
  });

  it("does not hash an APK that was already verified and announced", () => {
    expect(
      planBackgroundUpdate(
        input({
          partial: { written: 40_000_000, total: 40_000_000 },
          ready: true,
        }),
      ),
    ).toEqual({ kind: "skip", reason: "already-ready" });
  });

  it("restarts when the partial is larger than the release", () => {
    expect(
      planBackgroundUpdate(
        input({ partial: { written: 41_000_000, total: 40_000_000 } }),
      ),
    ).toEqual({ kind: "download", offset: 0, total: 40_000_000 });
  });

  it("treats a malformed partial as zero bytes", () => {
    expect(
      planBackgroundUpdate(
        input({ partial: { written: Number.NaN, total: -5 } }),
      ),
    ).toEqual({ kind: "download", offset: 0, total: 0 });
  });

  it("skips when the native modules are not in this APK", () => {
    expect(planBackgroundUpdate(input({ modulesAvailable: false }))).toEqual({
      kind: "skip",
      reason: "modules-missing",
    });
  });

  it("skips when automatic updates are off", () => {
    expect(planBackgroundUpdate(input({ autoUpdate: false }))).toEqual({
      kind: "skip",
      reason: "auto-update-off",
    });
  });

  it("skips without the notification permission", () => {
    expect(
      planBackgroundUpdate(input({ notificationsPermitted: false })),
    ).toEqual({ kind: "skip", reason: "notifications-off" });
  });

  it("skips the whole run on mobile data and unknown connections", () => {
    for (const network of ["cellular", "unknown", "offline", "vpn"] as const) {
      expect(planBackgroundUpdate(input({ network }))).toEqual({
        kind: "skip",
        reason: "network",
      });
    }
    expect(planBackgroundUpdate(input({ network: "ethernet" })).kind).toBe(
      "download",
    );
  });

  it("skips when the feed has nothing", () => {
    expect(planBackgroundUpdate(input({ update: null }))).toEqual({
      kind: "skip",
      reason: "no-update",
    });
  });

  it("skips the build that is already running", () => {
    expect(planBackgroundUpdate(input({ currentCode: 38 }))).toEqual({
      kind: "skip",
      reason: "up-to-date",
    });
  });

  it("still downloads when the running code is unknown", () => {
    expect(planBackgroundUpdate(input({ currentCode: 0 })).kind).toBe(
      "download",
    );
  });
});

describe("the run budget", () => {
  it("stops starting a download that cannot finish", () => {
    const deadline = backgroundDeadline(1_000_000, 60_000);
    expect(hasDownloadBudget(deadline, 1_010_000, 30_000)).toBe(true);
    expect(hasDownloadBudget(deadline, 1_050_000, 30_000)).toBe(false);
  });

  it("never sets a deadline in the past", () => {
    expect(backgroundDeadline(5, 0)).toBe(5);
    expect(backgroundDeadline(5, -10)).toBe(5);
  });
});

describe("the ready marker", () => {
  it("changes with the build and the signature", () => {
    expect(backgroundReadyId(UPDATE)).toBe("38:abc123");
    expect(
      backgroundReadyId({ ...UPDATE, versionCode: 39 }),
    ).not.toBe(backgroundReadyId(UPDATE));
    expect(
      backgroundReadyId({ ...UPDATE, sha256: "def456" }),
    ).not.toBe(backgroundReadyId(UPDATE));
  });

  it("tolerates a manifest without a sha256", () => {
    expect(backgroundReadyId({ ...UPDATE, sha256: undefined })).toBe("38:");
  });
});
