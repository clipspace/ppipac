import { describe, expect, it, vi } from "vitest";

import {
  requestApkInstall,
  subscribeApkInstallRequests,
} from "./update-request";

describe("update request bus", () => {
  it("delivers a request to every current listener", () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = subscribeApkInstallRequests(first);
    const offSecond = subscribeApkInstallRequests(second);
    requestApkInstall({
      stage: "manifest",
      reason: "OTA check failed",
      serverUrl: "https://ppipac.example",
    });
    expect(first).toHaveBeenCalledWith({
      stage: "manifest",
      reason: "OTA check failed",
      serverUrl: "https://ppipac.example",
    });
    expect(second).toHaveBeenCalledTimes(1);
    offFirst();
    offSecond();
  });

  it("keeps a request made before the gate mounts", () => {
    requestApkInstall({
      stage: "installer",
      reason: "Installer failed",
      prefixStage: false,
    });
    const listener = vi.fn();
    const off = subscribeApkInstallRequests(listener);
    expect(listener).toHaveBeenCalledWith({
      stage: "installer",
      reason: "Installer failed",
      prefixStage: false,
    });
    off();
  });
});
