import { describe, expect, it } from "vitest";

import {
  loginChromeVisible,
  loginFloatingControlsVisible,
  loginFloatingIssueVisible,
} from "./login-chrome";

describe("login chrome visibility", () => {
  it("shows the header and notes until hidden", () => {
    expect(loginChromeVisible(false)).toBe(true);
    expect(loginChromeVisible(true)).toBe(false);
  });

  it("shows floating controls only over a hidden signing-in browser", () => {
    expect(loginFloatingControlsVisible(false, "signingIn")).toBe(false);
    expect(loginFloatingControlsVisible(true, "signingIn")).toBe(true);
    expect(loginFloatingControlsVisible(true, "workspace")).toBe(false);
    expect(loginFloatingControlsVisible(true, "detected")).toBe(false);
    expect(loginFloatingControlsVisible(false, "detected")).toBe(false);
  });

  it("shows a floating issue notice only while hidden and signing in", () => {
    expect(loginFloatingIssueVisible(true, "signingIn", true)).toBe(true);
    expect(loginFloatingIssueVisible(true, "signingIn", false)).toBe(false);
    expect(loginFloatingIssueVisible(false, "signingIn", true)).toBe(false);
    expect(loginFloatingIssueVisible(true, "detected", true)).toBe(false);
    expect(loginFloatingIssueVisible(true, "workspace", true)).toBe(false);
  });
});
