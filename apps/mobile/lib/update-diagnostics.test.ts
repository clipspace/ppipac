import { describe, expect, it } from "vitest";

import {
  diagnosticsLine,
  diagnosticRows,
  formatAge,
  formatStamp,
  javascriptLabel,
  parseOtaHistory,
  runtimeGap,
  runtimeGapCopy,
  serializeOtaHistory,
  shortUpdateId,
  type DiagnosticsInput,
} from "./update-diagnostics";

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    app: { version: "0.5.0", buildNumber: 35, configRuntime: "0.5.0" },
    ota: {
      enabled: true,
      runtimeVersion: "0.5.0",
      channel: null,
      updateId: null,
      embeddedLaunch: true,
      publishedAt: null,
      pendingUpdateId: null,
      launchDurationMs: 412,
      emergencyReason: null,
    },
    history: { lastCheckAt: null, lastReason: null, lastError: null },
    apk: { version: "0.6.0", versionCode: 36, required: false },
    now: NOW,
    ...overrides,
  };
}

describe("shortUpdateId", () => {
  it("trims a UUID to the eight characters that fit a phone line", () => {
    expect(shortUpdateId("67cc139e-1d2c-4c5f-9c11-000000000000")).toBe(
      "67cc139e",
    );
    expect(shortUpdateId("short")).toBe("short");
    expect(shortUpdateId(null)).toBeNull();
    expect(shortUpdateId("  ")).toBeNull();
  });
});

describe("formatAge", () => {
  it("reads like the row a screenshot is taken of", () => {
    expect(formatAge(NOW - 5_000, NOW)).toBe("just now");
    expect(formatAge(NOW - 4 * 60_000, NOW)).toBe("4 min ago");
    expect(formatAge(NOW - 2 * 60 * 60_000, NOW)).toBe("2 h ago");
    expect(formatAge(NOW - 3 * 24 * 60 * 60_000, NOW)).toBe("3 d ago");
    expect(formatAge(null, NOW)).toBe("never");
  });
});

describe("formatStamp", () => {
  it("is UTC and cannot drift with the device locale", () => {
    expect(formatStamp(NOW)).toBe("2026-12-14 09:00Z");
    expect(formatStamp(null)).toBe("never");
  });
});

describe("javascriptLabel", () => {
  it("distinguishes bundled, downloaded and pending JavaScript", () => {
    expect(
      javascriptLabel(input().ota),
    ).toBe("JS bundled");
    expect(
      javascriptLabel({
        ...input().ota,
        embeddedLaunch: false,
        updateId: "67cc139e-aaaa-bbbb-cccc-dddddddddddd",
      }),
    ).toBe("JS 67cc139e");
    expect(
      javascriptLabel({
        ...input().ota,
        pendingUpdateId: "67cc139e-aaaa-bbbb-cccc-dddddddddddd",
      }),
    ).toBe("JS bundled, 67cc139e ready");
    expect(
      javascriptLabel({ ...input().ota, enabled: false }),
    ).toBe("JS off");
  });
});

describe("diagnosticsLine", () => {
  it("answers runtime, bundle and whether the app even asked", () => {
    expect(
      diagnosticsLine(
        input({
          history: { lastCheckAt: NOW - 4 * 60_000, lastReason: null, lastError: null },
        }),
      ),
    ).toBe(
      "ppipac 0.5.0 (35) · runtime 0.5.0 · JS bundled · checked 4 min ago",
    );
  });

  it("says no check ran yet instead of implying the app is current", () => {
    expect(diagnosticsLine(input())).toContain("no check yet");
  });

  it("flags a failed check without hiding the rest", () => {
    const line = diagnosticsLine(
      input({
        history: {
          lastCheckAt: NOW - 60_000,
          lastReason: null,
          lastError: "Unable to resolve host ppipac.solta.tech",
        },
      }),
    );
    expect(line).toContain("check failed");
    expect(line).toContain("runtime 0.5.0");
  });

  it("falls back to the compiled runtime when expo-updates cannot report it", () => {
    const line = diagnosticsLine(
      input({ ota: { ...input().ota, runtimeVersion: null } }),
    );
    expect(line).toContain("runtime 0.5.0");
  });
});

describe("runtimeGap", () => {
  it("names the oldest-link-in-the-chain case: old runtime, newer APK", () => {
    const gap = runtimeGap(input());
    expect(gap).toEqual({
      running: "0.5.0",
      newest: "0.6.0",
      versionCode: 36,
      required: false,
    });
  });

  it("stays quiet once this build runs the newest APK", () => {
    expect(
      runtimeGap(
        input({ app: { version: "0.6.0", buildNumber: 36, configRuntime: "0.6.0" } }),
      ),
    ).toBeNull();
  });

  it("stays quiet when the runtime already matches the newest APK", () => {
    expect(
      runtimeGap(
        input({
          app: { version: "0.5.0", buildNumber: 35, configRuntime: "0.5.0" },
          apk: { version: "0.5.0", versionCode: 35, required: false },
        }),
      ),
    ).toBeNull();
  });

  it("claims nothing without a runtime or without an APK feed", () => {
    expect(
      runtimeGap(
        input({ ota: { ...input().ota, runtimeVersion: null }, app: { ...input().app, configRuntime: null } }),
      ),
    ).toBeNull();
    expect(runtimeGap(input({ apk: null }))).toBeNull();
  });

  it("does not compare incompatible runtime schemes", () => {
    // A runtimeVersion that is not the app version must not produce a sentence
    // about an APK it cannot reason about.
    expect(
      runtimeGap(input({ ota: { ...input().ota, runtimeVersion: "1" } })),
    ).toBeNull();
  });
});

describe("runtimeGapCopy", () => {
  it("tells the user what to install instead of 'up to date'", () => {
    const gap = runtimeGap(input());
    expect(gap).not.toBeNull();
    expect(runtimeGapCopy(gap!)).toBe(
      "This build is too old for the current JavaScript. Install APK 0.6.0 (36) to keep getting updates.",
    );
  });

  it("drops the build number when the manifest does not carry one", () => {
    expect(
      runtimeGapCopy({ running: "0.5.0", newest: "0.6.0", versionCode: 0, required: true }),
    ).toContain("Install APK 0.6.0 to");
  });
});

describe("diagnosticRows", () => {
  it("keeps every value a screenshot might need", () => {
    const rows = diagnosticRows(
      input({
        ota: {
          ...input().ota,
          channel: "production",
          embeddedLaunch: false,
          updateId: "67cc139e-aaaa-bbbb-cccc-dddddddddddd",
          publishedAt: Date.parse("2026-12-08T13:07:00.000Z"),
        },
        history: {
          lastCheckAt: NOW - 120_000,
          lastReason: "noUpdateAvailableOnServer",
          lastError: null,
        },
      }),
    );
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row.value]));
    expect(byLabel.Runtime).toBe("0.5.0");
    expect(byLabel["Update id"]).toBe("67cc139e-aaaa-bbbb-cccc-dddddddddddd");
    expect(byLabel.Channel).toBe("production");
    expect(byLabel.Published).toBe("2026-12-08 13:07Z");
    expect(byLabel["Last check"]).toBe(
      "2026-12-14 08:58Z · noUpdateAvailableOnServer",
    );
    expect(byLabel["Last error"]).toBe("none");
    expect(byLabel["Newest APK"]).toBe("0.6.0 (36) · optional");
    expect(byLabel.Launch).toBe("412 ms");
  });

  it("surfaces an emergency launch, the one case that hides a bad bundle", () => {
    const rows = diagnosticRows(
      input({ ota: { ...input().ota, emergencyReason: "Failed to load stored update" } }),
    );
    expect(rows.find((row) => row.label === "Emergency")?.value).toBe(
      "Failed to load stored update",
    );
  });
});

describe("OtaHistory round-trip", () => {
  it("keeps the last check, reason and error", () => {
    const history = {
      lastCheckAt: NOW,
      lastReason: "updatePreviouslyFailed",
      lastError: "net::ERR_NAME_NOT_RESOLVED",
    };
    expect(parseOtaHistory(serializeOtaHistory(history))).toEqual(history);
  });

  it("treats anything malformed as no history", () => {
    expect(parseOtaHistory(null)).toEqual({
      lastCheckAt: null,
      lastReason: null,
      lastError: null,
    });
    expect(parseOtaHistory("{")).toEqual({
      lastCheckAt: null,
      lastReason: null,
      lastError: null,
    });
    expect(parseOtaHistory('{"lastCheckAt":"yesterday"}')).toEqual({
      lastCheckAt: null,
      lastReason: null,
      lastError: null,
    });
  });
});
