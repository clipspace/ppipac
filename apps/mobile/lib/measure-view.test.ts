import { describe, expect, it, vi } from "vitest";

import { measureViewInWindow, type Measurable } from "./measure-view";

describe("measureViewInWindow", () => {
  it("reports a valid window rect", () => {
    const view: Measurable = {
      measureInWindow: (callback) => callback(10, 20, 30, 40),
    };
    const onMeasured = vi.fn();
    measureViewInWindow(view, onMeasured);
    expect(onMeasured).toHaveBeenCalledWith({ x: 10, y: 20, width: 30, height: 40 });
  });

  it("turns zero-size, non-finite and missing views into null", () => {
    const onMeasured = vi.fn();
    measureViewInWindow(null, onMeasured);
    expect(onMeasured).toHaveBeenLastCalledWith(null);

    measureViewInWindow(
      { measureInWindow: (callback) => callback(0, 0, 0, 40) },
      onMeasured,
    );
    expect(onMeasured).toHaveBeenLastCalledWith(null);

    measureViewInWindow(
      { measureInWindow: (callback) => callback(0, 0, Number.NaN, 40) },
      onMeasured,
    );
    expect(onMeasured).toHaveBeenLastCalledWith(null);
  });

  it("catches native errors and reports null", () => {
    const onMeasured = vi.fn();
    measureViewInWindow(
      {
        measureInWindow: () => {
          throw new Error("unmounted");
        },
      },
      onMeasured,
    );
    expect(onMeasured).toHaveBeenCalledWith(null);
  });
});
