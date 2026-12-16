import { describe, expect, it } from "vitest";

import { decideAuthRoute, type AuthStatus } from "./auth-route";

describe("auth routing", () => {
  it("shows the boot screen while the session is restoring", () => {
    for (const surface of ["entry", "auth", "app"] as const) {
      expect(decideAuthRoute("booting", surface)).toEqual({ kind: "boot" });
    }
  });

  it("sends an unconfigured device to setup from every surface", () => {
    for (const surface of ["entry", "auth", "app"] as const) {
      expect(decideAuthRoute("needs_setup", surface)).toEqual({
        kind: "redirect",
        href: "/setup",
      });
    }
  });

  it("keeps the retry screen at the entry and bounces the groups back to it", () => {
    expect(decideAuthRoute("restore_failed", "entry")).toEqual({
      kind: "render",
    });
    expect(decideAuthRoute("restore_failed", "auth")).toEqual({
      kind: "redirect",
      href: "/",
    });
    expect(decideAuthRoute("restore_failed", "app")).toEqual({
      kind: "redirect",
      href: "/",
    });
  });

  it("opens the workspace once unlocked, except the onboarding picker", () => {
    expect(decideAuthRoute("unlocked", "app")).toEqual({ kind: "render" });
    expect(decideAuthRoute("unlocked", "entry")).toEqual({
      kind: "redirect",
      href: "/(app)",
    });
    expect(decideAuthRoute("unlocked", "auth", "/(auth)/welcome")).toEqual({
      kind: "render",
    });
    expect(decideAuthRoute("unlocked", "auth", "/(auth)/unlock")).toEqual({
      kind: "redirect",
      href: "/(app)",
    });
  });

  it("sends a locked session to the unlock screen from anywhere else", () => {
    expect(decideAuthRoute("locked", "app")).toEqual({
      kind: "redirect",
      href: "/(auth)/unlock",
    });
    expect(decideAuthRoute("locked", "entry")).toEqual({
      kind: "redirect",
      href: "/(auth)/unlock",
    });
    expect(decideAuthRoute("locked", "auth", "/(auth)/unlock")).toEqual({
      kind: "render",
    });
  });

  it("keeps signed-out screens in the auth group and leaves unlock for login", () => {
    expect(decideAuthRoute("signed_out", "app")).toEqual({
      kind: "redirect",
      href: "/(auth)/login",
    });
    expect(decideAuthRoute("signed_out", "entry")).toEqual({
      kind: "redirect",
      href: "/(auth)/login",
    });
    expect(decideAuthRoute("signed_out", "auth", "/(auth)/login")).toEqual({
      kind: "render",
    });
    expect(decideAuthRoute("signed_out", "auth", "/(auth)/unlock")).toEqual({
      kind: "redirect",
      href: "/(auth)/login",
    });
  });

  it("never asks two surfaces to redirect to different places for one status", () => {
    const statuses: AuthStatus[] = [
      "booting",
      "needs_setup",
      "signed_out",
      "locked",
      "unlocked",
      "restore_failed",
    ];
    for (const status of statuses) {
      const entry = decideAuthRoute(status, "entry");
      const app = decideAuthRoute(status, "app");
      const auth = decideAuthRoute(status, "auth");
      const hrefs = [entry, app, auth]
        .filter(
          (decision): decision is { kind: "redirect"; href: string } =>
            decision.kind === "redirect",
        )
        .map((decision) => decision.href);
      // Opposing Redirects during a status flip are what left the router
      // empty, so every surface that redirects must agree on the target.
      expect(new Set(hrefs).size).toBeLessThanOrEqual(1);
    }
  });
});
