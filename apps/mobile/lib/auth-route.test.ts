import { describe, expect, it } from "vitest";

import {
  decideAuthRoute,
  focusedPathFromRouteChain,
  focusedRouteChain,
  isSharePathname,
  redirectAlreadyAt,
  redirectMessage,
  shouldIssueAuthRedirect,
  type AuthStatus,
} from "./auth-route";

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

  it("always has something to paint, whatever the status", () => {
    const statuses: AuthStatus[] = [
      "booting",
      "needs_setup",
      "signed_out",
      "locked",
      "unlocked",
      "restore_failed",
    ];
    for (const status of statuses) {
      for (const surface of ["entry", "auth", "app"] as const) {
        for (const pathname of ["", "/(auth)/unlock", "/(auth)/welcome"]) {
          const decision = decideAuthRoute(status, surface, pathname);
          // A bare null is what left the window green: a redirect must carry
          // copy for the fallback, and boot/render already draw a screen.
          if (decision.kind === "redirect") {
            expect(redirectMessage(decision.href)).not.toBe("");
          } else {
            // boot paints the splash screen, render paints the route.
            expect(["boot", "render"]).toContain(decision.kind);
          }
        }
      }
    }
  });

  it("names the destination while a redirect is in flight", () => {
    expect(redirectMessage("/(auth)/unlock")).toBe("Waiting for your key…");
    expect(redirectMessage("/(auth)/login")).toBe("Opening sign-in…");
    expect(redirectMessage("/setup")).toBe("Choosing a server…");
    expect(redirectMessage("/(app)")).toBe("Opening the workspace…");
    expect(redirectMessage("/")).toBe("Opening the workspace…");
  });

  it("does not re-issue a redirect when the pathname is already the target", () => {
    expect(redirectAlreadyAt("/unlock", "/(auth)/unlock")).toBe(true);
    expect(redirectAlreadyAt("/(auth)/unlock", "/(auth)/unlock")).toBe(true);
    expect(redirectAlreadyAt("/login", "/(auth)/login")).toBe(true);
    expect(redirectAlreadyAt("/setup", "/setup")).toBe(true);
    expect(redirectAlreadyAt("/welcome", "/(auth)/welcome")).toBe(true);
    expect(redirectAlreadyAt("/chat/abc", "/(auth)/unlock")).toBe(false);
    expect(redirectAlreadyAt("", "/(auth)/unlock")).toBe(false);
  });

  it("keeps redirecting away from an ambiguous index pathname", () => {
    // Entry `/` and the app group index `/(app)` share `/`; skipping would
    // strand app/index.tsx on its fallback forever.
    expect(redirectAlreadyAt("/", "/(app)")).toBe(false);
    expect(redirectAlreadyAt("/", "/")).toBe(false);
    expect(redirectAlreadyAt("/settings", "/(app)")).toBe(false);
  });
});

describe("pending share precedence", () => {
  it("lets ShareIntentGate own /share instead of redirecting to app or welcome", () => {
    for (const pathname of [
      "/(auth)/login",
      "/(auth)/unlock",
      "/(auth)/register",
      "/(auth)/welcome",
      "",
    ]) {
      expect(
        decideAuthRoute("unlocked", "auth", pathname, { pendingShare: true }),
      ).toEqual({ kind: "pending-share" });
    }
    expect(
      decideAuthRoute("unlocked", "entry", "/", { pendingShare: true }),
    ).toEqual({ kind: "pending-share" });
    expect(
      decideAuthRoute("unlocked", "entry", "", { pendingShare: true }),
    ).toEqual({ kind: "pending-share" });
    // The workspace stays mounted underneath; the gate pushes over it.
    expect(
      decideAuthRoute("unlocked", "app", "/", { pendingShare: true }),
    ).toEqual({ kind: "render" });
  });

  it("still routes signed-out, locked and offline statuses normally while a share waits", () => {
    expect(
      decideAuthRoute("signed_out", "auth", "/(auth)/login", {
        pendingShare: true,
      }),
    ).toEqual({ kind: "render" });
    expect(
      decideAuthRoute("locked", "auth", "/(auth)/unlock", {
        pendingShare: true,
      }),
    ).toEqual({ kind: "render" });
    expect(
      decideAuthRoute("restore_failed", "entry", "/", { pendingShare: true }),
    ).toEqual({ kind: "render" });
  });

  it("keeps the normal login to app redirect when there is no pending share", () => {
    expect(
      decideAuthRoute("unlocked", "auth", "/(auth)/login", {
        pendingShare: false,
      }),
    ).toEqual({ kind: "redirect", href: "/(app)" });
    expect(
      decideAuthRoute("unlocked", "entry", "/", { pendingShare: false }),
    ).toEqual({ kind: "redirect", href: "/(app)" });
    expect(
      decideAuthRoute("unlocked", "auth", "/(auth)/welcome", {
        pendingShare: false,
      }),
    ).toEqual({ kind: "render" });
  });

  it("keeps a hidden auth/entry group quiet on /share and workspace routes", () => {
    expect(decideAuthRoute("unlocked", "auth", "/share")).toEqual({
      kind: "render",
    });
    expect(decideAuthRoute("unlocked", "auth", "/chat/abc")).toEqual({
      kind: "render",
    });
    expect(decideAuthRoute("unlocked", "entry", "/share")).toEqual({
      kind: "boot",
    });
    expect(decideAuthRoute("unlocked", "entry", "/(app)/chat/abc")).toEqual({
      kind: "boot",
    });
  });
});

describe("auth redirect guard", () => {
  it("never redirects to app from /share or a deeper workspace screen", () => {
    expect(shouldIssueAuthRedirect("/share", "/(app)")).toBe(false);
    expect(shouldIssueAuthRedirect("/share?x=1", "/(app)")).toBe(false);
    expect(shouldIssueAuthRedirect("/chat/abc", "/(app)")).toBe(false);
    expect(shouldIssueAuthRedirect("/settings", "/(app)")).toBe(false);
    expect(shouldIssueAuthRedirect("/(app)/chat/abc", "/(app)")).toBe(false);
  });

  it("still redirects login/unlock/entry to the app", () => {
    expect(shouldIssueAuthRedirect("/login", "/(app)")).toBe(true);
    expect(shouldIssueAuthRedirect("/(auth)/unlock", "/(app)")).toBe(true);
    expect(shouldIssueAuthRedirect("/register", "/(app)")).toBe(true);
    expect(shouldIssueAuthRedirect("/", "/(app)")).toBe(true);
    expect(shouldIssueAuthRedirect("", "/(app)")).toBe(true);
  });

  it("skips a redirect that already landed at its own target", () => {
    expect(shouldIssueAuthRedirect("/login", "/(auth)/login")).toBe(false);
    expect(shouldIssueAuthRedirect("/unlock", "/(auth)/unlock")).toBe(false);
    expect(shouldIssueAuthRedirect("/welcome", "/(auth)/welcome")).toBe(false);
  });

  it("does not clobber /share with onboarding or settings redirects", () => {
    expect(shouldIssueAuthRedirect("/share", "/(auth)/welcome")).toBe(false);
    expect(shouldIssueAuthRedirect("/share", "/(app)/settings")).toBe(false);
    // Inline onboarding from the workspace still works.
    expect(shouldIssueAuthRedirect("/chat/abc", "/(auth)/welcome")).toBe(true);
    expect(shouldIssueAuthRedirect("/", "/(auth)/welcome")).toBe(true);
  });

  it("lets auth and offline gates still pull a locked user off /share", () => {
    expect(shouldIssueAuthRedirect("/share", "/(auth)/login")).toBe(true);
    expect(shouldIssueAuthRedirect("/share", "/(auth)/unlock")).toBe(true);
    expect(shouldIssueAuthRedirect("/share", "/setup")).toBe(true);
    expect(shouldIssueAuthRedirect("/share", "/")).toBe(true);
  });

  it("reads the live focused route from a frozen nested state", () => {
    const shareState = {
      index: 1,
      routes: [
        { name: "index" },
        { name: "share" },
      ],
    };
    expect(focusedRouteChain(shareState)).toEqual(["share"]);
    expect(focusedPathFromRouteChain(["share"])).toBe("/share");
    expect(isSharePathname(focusedPathFromRouteChain(["__root", "share"]))).toBe(
      true,
    );

    const authState = {
      routes: [
        {
          name: "__root",
          state: {
            index: 0,
            routes: [
              { name: "(auth)", state: { routes: [{ name: "login" }] } },
            ],
          },
        },
      ],
    };
    expect(focusedRouteChain(authState)).toEqual(["__root", "(auth)", "login"]);
    expect(focusedPathFromRouteChain(["__root", "(auth)", "login"])).toBe(
      "/(auth)/login",
    );
    expect(
      shouldIssueAuthRedirect(
        focusedPathFromRouteChain(["__root", "(auth)", "login"]),
        "/(app)",
      ),
    ).toBe(true);
    expect(
      shouldIssueAuthRedirect(
        focusedPathFromRouteChain(["__root", "share"]),
        "/(app)",
      ),
    ).toBe(false);
    expect(focusedPathFromRouteChain(["__root", "(app)", "index"])).toBe(
      "/(app)",
    );
    expect(focusedRouteChain(null)).toEqual([]);
    expect(focusedPathFromRouteChain([])).toBe("");
  });
});
