import { describe, expect, it } from "vitest";

import { otaStateLine } from "./ota-state";

describe("otaStateLine", () => {
  it("names the day a downloaded update was published", () => {
    expect(
      otaStateLine({
        enabled: true,
        embeddedLaunch: false,
        updateId: "abc",
        createdAt: new Date("2026-12-08T13:07:00.000Z"),
      }),
    ).toBe("Running a JavaScript update published 2026-12-08.");
  });

  it("does not claim an update when the bundled JavaScript runs", () => {
    const text = otaStateLine({
      enabled: true,
      embeddedLaunch: true,
      updateId: null,
      createdAt: null,
    });
    expect(text).toBe("Running the JavaScript bundled with this build.");
  });

  it("treats a missing id as the bundled build", () => {
    expect(
      otaStateLine({
        enabled: true,
        embeddedLaunch: false,
        updateId: null,
        createdAt: new Date("2026-12-08T13:07:00.000Z"),
      }),
    ).toBe("Running the JavaScript bundled with this build.");
  });

  it("is honest when the build cannot update itself", () => {
    const text = otaStateLine({
      enabled: false,
      embeddedLaunch: true,
      updateId: null,
      createdAt: null,
    });
    expect(text).toContain("only a new APK");
  });
});
