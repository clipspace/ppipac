import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  platform: { OS: "android" },
  push: vi.fn(),
  pickCameraImage: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: mocks.platform }));
vi.mock("expo-router", () => ({ router: { push: mocks.push } }));
vi.mock("./media", () => ({ pickCameraImage: mocks.pickCameraImage }));

import { openCameraCapture, takeCameraResult } from "./camera-route";

const asset = {
  uri: "file:///cache/Camera/photo.jpg",
  name: "photo-1.jpg",
  type: "image/jpeg",
};

describe("camera route bridge", () => {
  beforeEach(() => {
    mocks.platform.OS = "android";
    mocks.push.mockReset();
    mocks.pickCameraImage.mockReset();
  });

  it("pushes the camera modal with a clamped gallery limit", async () => {
    const pending = openCameraCapture(4.8);
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/camera",
      params: { limit: "4" },
    });
    takeCameraResult([asset]);
    await expect(pending).resolves.toEqual([asset]);
  });

  it("joins the open camera instead of pushing a second screen", async () => {
    const first = openCameraCapture(1);
    const second = openCameraCapture(3);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    takeCameraResult([asset]);
    await expect(first).resolves.toEqual([asset]);
    await expect(second).resolves.toEqual([asset]);
  });

  it("can open again after the previous camera settled", async () => {
    const first = openCameraCapture(1);
    takeCameraResult(null);
    await expect(first).resolves.toEqual([]);
    const second = openCameraCapture(2);
    expect(mocks.push).toHaveBeenCalledTimes(2);
    takeCameraResult([asset]);
    await expect(second).resolves.toEqual([asset]);
  });

  it("treats null as cancel", async () => {
    const pending = openCameraCapture(1);
    takeCameraResult(null);
    await expect(pending).resolves.toEqual([]);
  });

  it("settles as cancel and allows retry when navigation throws", async () => {
    mocks.push.mockImplementationOnce(() => {
      throw new Error("navigation not ready");
    });
    await expect(openCameraCapture(2)).resolves.toEqual([]);

    const retry = openCameraCapture(2);
    expect(mocks.push).toHaveBeenCalledTimes(2);
    takeCameraResult([asset]);
    await expect(retry).resolves.toEqual([asset]);
  });

  it("uses the system camera fallback on web without pushing a route", async () => {
    mocks.platform.OS = "web";
    mocks.pickCameraImage.mockResolvedValue(asset);
    await expect(openCameraCapture(2)).resolves.toEqual([asset]);
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.pickCameraImage.mockResolvedValue(null);
    await expect(openCameraCapture(2)).resolves.toEqual([]);
  });
});
