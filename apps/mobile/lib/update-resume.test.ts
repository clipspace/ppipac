import { describe, expect, it } from "vitest";

import { downloadProgress } from "./update-progress";
import {
  decideResume,
  looksLikeNetworkError,
  parsePartialRecord,
  partialCleanupUris,
  partialKey,
  partialProgress,
  pausedCopy,
  pausedLine,
  samePartialKey,
  serializePartialRecord,
  type PartialRecord,
  type ResumeInput,
} from "./update-resume";

const UPDATE = {
  apk_url: "https://ppipac.example/downloads/app.apk",
  versionCode: 12,
  sha256: "  ABCDEF0123  ",
};

function record(overrides: Partial<PartialRecord> = {}): PartialRecord {
  return {
    key: partialKey(UPDATE),
    written: 18 * 1024 * 1024,
    total: 40 * 1024 * 1024,
    fileUri: "file:///cache/ppipac-0.5.0.apk",
    at: 1_700_000_000_000,
    ...overrides,
  };
}

function input(overrides: Partial<ResumeInput> = {}): ResumeInput {
  return {
    record: record(),
    key: partialKey(UPDATE),
    fileSize: 18 * 1024 * 1024,
    ranges: "advertised",
    ...overrides,
  };
}

describe("the partial key", () => {
  it("normalises the URL and the sha256", () => {
    expect(partialKey(UPDATE)).toEqual({
      url: UPDATE.apk_url,
      versionCode: 12,
      sha256: "abcdef0123",
    });
    expect(partialKey({ apk_url: "  x.apk  ", versionCode: 3 }).sha256).toBe(
      null,
    );
    expect(partialKey({ apk_url: "x.apk", versionCode: 3 }).sha256).toBeNull();
  });

  it("separates builds, URLs and signatures", () => {
    const base = partialKey(UPDATE);
    expect(samePartialKey(base, partialKey(UPDATE))).toBe(true);
    expect(samePartialKey(base, partialKey({ ...UPDATE, versionCode: 13 }))).toBe(
      false,
    );
    expect(
      samePartialKey(base, partialKey({ ...UPDATE, apk_url: "https://other/x.apk" })),
    ).toBe(false);
    expect(
      samePartialKey(base, partialKey({ ...UPDATE, sha256: "111111" })),
    ).toBe(false);
  });
});

describe("the stored record", () => {
  it("round-trips and tolerates a missing sha", () => {
    const original = record();
    expect(parsePartialRecord(serializePartialRecord(original))).toEqual(original);
    const unsigned = record({ key: partialKey({ ...UPDATE, sha256: undefined }) });
    expect(parsePartialRecord(serializePartialRecord(unsigned))).toEqual(unsigned);
  });

  it("rejects anything it cannot trust", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "not json",
      "[]",
      "{}",
      '{"key":{"url":"","versionCode":1,"sha256":null},"written":1,"total":2,"fileUri":"x","at":1}',
      '{"key":{"url":"x","versionCode":1,"sha256":null},"written":-1,"total":2,"fileUri":"x","at":1}',
      '{"key":{"url":"x","versionCode":1,"sha256":null},"written":1,"total":2,"at":1}',
    ]) {
      expect(parsePartialRecord(raw)).toBeNull();
    }
  });
});

describe("deciding whether a partial may be resumed", () => {
  it("resumes from the offset when ranges are advertised and the key matches", () => {
    expect(decideResume(input())).toEqual({
      kind: "resume",
      offset: 18 * 1024 * 1024,
      total: 40 * 1024 * 1024,
    });
  });

  it("resumes even when the total is unknown", () => {
    expect(
      decideResume(input({ record: record({ total: 0 }) })),
    ).toEqual({ kind: "resume", offset: 18 * 1024 * 1024, total: 0 });
  });

  it("does not resume into a different build", () => {
    const decision = decideResume(
      input({ key: partialKey({ ...UPDATE, versionCode: 13 }) }),
    );
    expect(decision).toEqual({ kind: "clean", reason: "new-build" });
  });

  it("does not resume without Accept-Ranges", () => {
    expect(decideResume(input({ ranges: "missing" }))).toEqual({
      kind: "clean",
      reason: "no-ranges",
    });
  });

  it("keeps the bytes when the server cannot be asked", () => {
    expect(decideResume(input({ ranges: "unreachable" }))).toEqual({
      kind: "offline",
    });
  });

  it("starts clean when there is no record or no file", () => {
    expect(decideResume(input({ record: null, fileSize: null }))).toEqual({
      kind: "clean",
      reason: "no-partial",
    });
    expect(decideResume(input({ fileSize: null }))).toEqual({
      kind: "clean",
      reason: "missing-file",
    });
    expect(decideResume(input({ fileSize: 0 }))).toEqual({
      kind: "clean",
      reason: "missing-file",
    });
  });

  it("throws away a file larger than the release", () => {
    expect(decideResume(input({ fileSize: 41 * 1024 * 1024 }))).toEqual({
      kind: "clean",
      reason: "wrong-size",
    });
  });

  it("goes straight to verification when every byte is present", () => {
    expect(decideResume(input({ fileSize: 40 * 1024 * 1024 }))).toEqual({
      kind: "complete",
      written: 40 * 1024 * 1024,
      total: 40 * 1024 * 1024,
    });
  });
});

describe("paused progress", () => {
  it("maps partial bytes to the whole-file fraction", () => {
    const progress = partialProgress(15.4 * 1024 * 1024, 48 * 1024 * 1024);
    expect(progress.measurable).toBe(true);
    expect(progress.percent).toBe(32);
    expect(progress.fraction).toBeCloseTo(15.4 / 48, 6);
    expect(pausedLine(progress)).toBe("15.4 / 48.0 MB · paused");
  });

  it("prints bytes only when the total is unknown", () => {
    const progress = partialProgress(3 * 1024 * 1024, 0);
    expect(progress.measurable).toBe(false);
    expect(progress.fraction).toBe(0);
    expect(pausedLine(progress)).toBe("3.0 MB · paused");
  });

  it("never claims more than the whole file", () => {
    const progress = partialProgress(60 * 1024 * 1024, 48 * 1024 * 1024);
    expect(progress.fraction).toBe(1);
    expect(progress.percent).toBe(100);
    expect(partialProgress(-4, 48 * 1024 * 1024).written).toBe(0);
  });

  it("reuses the same arithmetic as a live download", () => {
    const live = downloadProgress(8 * 1024 * 1024, 40 * 1024 * 1024);
    expect(partialProgress(8 * 1024 * 1024, 40 * 1024 * 1024)).toEqual(live);
  });
});

describe("the paused and offline copy", () => {
  it("explains a dropped connection in the offline tone", () => {
    expect(pausedCopy("offline")).toBe(
      "You're offline. Resume when you're back.",
    );
  });

  it("has a short, distinct sentence for every reason", () => {
    const lines = (
      [
        "offline",
        "wifi",
        "background",
        "stalled",
        "restart",
        "manual",
        "unknown",
      ] as const
    ).map(pausedCopy);
    expect(new Set(lines).size).toBe(lines.length);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(80);
      expect(line.endsWith(".")).toBe(true);
    }
  });
});

describe("recognising a connection failure", () => {
  it("accepts the shared transport codes", () => {
    expect(looksLikeNetworkError({ status: 0, code: "network_error" })).toBe(true);
    expect(looksLikeNetworkError({ status: 0, code: "timeout" })).toBe(true);
  });

  it("accepts the messages OkHttp throws when the route goes away", () => {
    for (const message of [
      "Unable to resolve host \"ppipac.solta.tech\": No address associated with hostname",
      "Failed to connect to /100.64.0.1:8080",
      "Connection reset",
      "java.net.SocketTimeoutException: timeout",
      "Software caused connection abort",
    ]) {
      expect(looksLikeNetworkError(new Error(message))).toBe(true);
    }
  });

  it("accepts wrapped ExpoUpdates/fetch/DNS failures from the OTA path", () => {
    for (const message of [
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: Unable to resolve host \"ppipac.solta.tech\": No address associated with hostname.",
      "java.net.UnknownHostException: Unable to resolve host \"ppipac.solta.tech\"",
      "fetch failed: java.net.UnknownHostException: ppipac.solta.tech",
      "TypeError: Network request failed",
      "java.net.ConnectException: Connection refused",
      "ENOTFOUND ppipac.solta.tech",
      "EAI_AGAIN",
      "Request timed out",
      "The device is offline",
    ]) {
      expect(looksLikeNetworkError(new Error(message))).toBe(true);
    }
    const wrapped = new Error(
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected.",
      { cause: new Error("fetch failed") },
    );
    expect(looksLikeNetworkError(wrapped)).toBe(true);
  });

  it("accepts transient manifest/server gateway failures (5xx) as retryable", () => {
    for (const message of [
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: The update server answered 502.",
      "Failed to download remote update: HTTP 502",
      "Unexpected status code 502",
      "502 Bad Gateway",
      "503 Service Unavailable",
      "504 Gateway Timeout",
      "The update server answered 500.",
      "Status code 503",
      "Internal Server Error",
    ]) {
      expect(looksLikeNetworkError(new Error(message))).toBe(true);
      expect(looksLikeNetworkError(message)).toBe(true);
    }
    expect(looksLikeNetworkError({ status: 500, code: "internal" })).toBe(true);
    expect(looksLikeNetworkError({ status: 502, code: "bad_gateway" })).toBe(true);
    const wrapped = new Error(
      "Call to function 'ExpoUpdates.fetchUpdateAsync' has been rejected.",
      { cause: { status: 503 } },
    );
    expect(looksLikeNetworkError(wrapped)).toBe(true);
    const wrappedMessage = new Error(
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected.",
      { cause: new Error("java.io.IOException: 502 Bad Gateway") },
    );
    expect(looksLikeNetworkError(wrappedMessage)).toBe(true);
  });

  it("treats EOF/truncation as fatal unless a nested cause is clearly network", () => {
    for (const message of [
      "unexpected end of file",
      "Unexpected end of stream",
      "Unexpected end of JSON input",
      "Failed to download remote update: unexpected end of file",
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: unexpected end of file",
      "manifest parse error: unexpected end of file",
      "Manifest JSON truncated",
    ]) {
      expect(looksLikeNetworkError(new Error(message))).toBe(false);
      expect(looksLikeNetworkError(message)).toBe(false);
    }
    // Wrapped/top-level EOF with only a parse failure behind it stays fatal.
    const manifestEof = new Error("Manifest parse error: unexpected end of file", {
      cause: new Error("JSON.parse: unexpected end of input"),
    });
    expect(looksLikeNetworkError(manifestEof)).toBe(false);
    const wrappedEof = new Error(
      "Call to function 'ExpoUpdates.fetchUpdateAsync' has been rejected.",
      { cause: new Error("unexpected end of file") },
    );
    expect(looksLikeNetworkError(wrappedEof)).toBe(false);

    // EOF only becomes transient when a clearly network cause is nested.
    const networkEof = new Error("unexpected end of stream", {
      cause: new Error("Connection reset"),
    });
    expect(looksLikeNetworkError(networkEof)).toBe(true);
    const wrappedNetworkEof = new Error(
      "Call to function 'ExpoUpdates.fetchUpdateAsync' has been rejected.",
      {
        cause: new Error("unexpected end of file", {
          cause: new Error("fetch failed"),
        }),
      },
    );
    expect(looksLikeNetworkError(wrappedNetworkEof)).toBe(true);
  });

  it("does not classify expo-updates wrappers or manifest failures as network", () => {
    for (const message of [
      "Failed to download remote update",
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected.",
      "checkForUpdateAsync",
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: Failed to download remote update: Manifest signature verification failed.",
      "Failed to download remote update: manifest parse error",
      "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected. → Caused by: Checksum mismatch for asset bundle.",
      "Manifest signature is invalid",
    ]) {
      expect(looksLikeNetworkError(new Error(message))).toBe(false);
    }
  });

  it("does not call a 4xx answer, checksum or apply failure a network failure", () => {
    expect(looksLikeNetworkError({ status: 404, code: "not_found" })).toBe(false);
    expect(looksLikeNetworkError(new Error("The update server answered 404."))).toBe(
      false,
    );
    expect(looksLikeNetworkError(new Error("Update canceled."))).toBe(false);
    expect(
      looksLikeNetworkError(
        new Error(
          "Call to function 'ExpoUpdates.fetchUpdateAsync' has been rejected. → Caused by: Checksum mismatch for asset bundle.",
        ),
      ),
    ).toBe(false);
    expect(
      looksLikeNetworkError(
        new Error("Apply failed: Android refused to reload the downloaded update."),
      ),
    ).toBe(false);
    expect(
      looksLikeNetworkError(new Error("Installer failed: no activity found")),
    ).toBe(false);
    expect(looksLikeNetworkError(null)).toBe(false);
    expect(looksLikeNetworkError(undefined)).toBe(false);
  });
});

describe("partial cleanup scope", () => {
  const currentTarget = "file:///cache/ppipac-updates/ppipac-0.6.27.apk";

  it("includes the record file only when it matches the current target", () => {
    expect(
      partialCleanupUris(
        currentTarget,
        record({
          fileUri: "file:///cache/ppipac-updates/ppipac-0.6.26.apk",
        }),
      ),
    ).toEqual([currentTarget]);
    expect(
      partialCleanupUris(currentTarget, record({ fileUri: currentTarget })),
    ).toEqual([currentTarget]);
    expect(partialCleanupUris(currentTarget, null)).toEqual([currentTarget]);
  });
});
