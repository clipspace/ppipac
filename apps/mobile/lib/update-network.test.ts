import { describe, expect, it } from "vitest";

import {
  canDownloadOnCurrentNetwork,
  decideUpdateDownload,
  isAllowedUpdateNetwork,
  isMeteredUpdateNetwork,
  normalizeUpdateNetwork,
} from "./update-network";

describe("normalizeUpdateNetwork", () => {
  it("recognises Wi-Fi and ethernet as allowed", () => {
    expect(
      normalizeUpdateNetwork({ type: "WIFI", isConnected: true }),
    ).toBe("wifi");
    expect(
      normalizeUpdateNetwork({ type: "ETHERNET", isConnected: true }),
    ).toBe("ethernet");
    expect(isAllowedUpdateNetwork("wifi")).toBe(true);
    expect(isAllowedUpdateNetwork("ethernet")).toBe(true);
  });

  it("recognises cellular as metered and blocked", () => {
    expect(
      normalizeUpdateNetwork({ type: "CELLULAR", isConnected: true }),
    ).toBe("cellular");
    expect(isMeteredUpdateNetwork("cellular")).toBe(true);
    expect(canDownloadOnCurrentNetwork("cellular")).toBe(false);
  });

  it("is honest about offline and unknown states", () => {
    expect(
      normalizeUpdateNetwork({
        type: "WIFI",
        isConnected: false,
      }),
    ).toBe("offline");
    expect(
      normalizeUpdateNetwork({
        type: "WIFI",
        isConnected: true,
        isInternetReachable: false,
      }),
    ).toBe("offline");
    expect(normalizeUpdateNetwork({ type: "NONE" })).toBe("offline");
    expect(normalizeUpdateNetwork({})).toBe("unknown");
    expect(normalizeUpdateNetwork(null)).toBe("unknown");
    expect(normalizeUpdateNetwork({ type: "UNKNOWN" })).toBe("unknown");
    expect(canDownloadOnCurrentNetwork("unknown")).toBe(false);
    expect(canDownloadOnCurrentNetwork("offline")).toBe(false);
  });
});

describe("decideUpdateDownload", () => {
  it("allows automatic downloads on Wi-Fi and ethernet", () => {
    expect(decideUpdateDownload("wifi")).toBe("allow");
    expect(decideUpdateDownload("ethernet")).toBe("allow");
  });

  it("blocks automatic downloads on cellular, metered, unknown and offline", () => {
    for (const network of [
      "cellular",
      "vpn",
      "bluetooth",
      "other",
      "unknown",
      "offline",
    ] as const) {
      expect(decideUpdateDownload(network)).toBe("block");
    }
  });

  it("asks for confirmation on a manual check over mobile data", () => {
    expect(decideUpdateDownload("cellular", { manual: true })).toBe("confirm");
    expect(decideUpdateDownload("unknown", { manual: true })).toBe("confirm");
    expect(decideUpdateDownload("wifi", { manual: true })).toBe("allow");
  });

  it("honours a manual override, but never overrides being offline", () => {
    expect(
      canDownloadOnCurrentNetwork("cellular", { manualOverride: true }),
    ).toBe(true);
    expect(
      canDownloadOnCurrentNetwork("unknown", { manualOverride: true }),
    ).toBe(true);
    expect(
      canDownloadOnCurrentNetwork("wifi", { manualOverride: true }),
    ).toBe(true);
    expect(
      canDownloadOnCurrentNetwork("offline", { manualOverride: true }),
    ).toBe(false);
  });
});
