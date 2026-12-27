import { describe, expect, it } from "vitest";

import {
  ADD_APPS_CLOSED,
  ADD_APP_SOURCES,
  addAppsBack,
  addAppsClose,
  addAppsHeader,
  addAppsLauncher,
  addAppsPick,
  connectedSources,
  contentReveal,
  fieldDelay,
  launcherSources,
  morphGeometry,
  notConnectedSources,
  otpPasteOffer,
  sourceConnected,
  tileDelay,
  worstAccountStatus,
  worstStatus,
} from "./add-apps";
import { SOURCE_IDS, SOURCE_META } from "./beta";
import type { AccountStatus, BridgeAccount, Source } from "./types";

function account(
  source: Source,
  status: AccountStatus = "connected",
  id = `${source}-1`,
): BridgeAccount {
  return {
    id,
    source,
    display_name: SOURCE_META[source].label,
    remote_account_id: null,
    status,
    last_error: null,
    capabilities: SOURCE_META[source].capabilities,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    mode: null,
  };
}

describe("add-apps state machine", () => {
  it("walks closed → launcher → login → back → launcher → back → closed", () => {
    const launcher = addAppsLauncher();
    expect(launcher).toEqual({ phase: "launcher", source: null });

    const login = addAppsPick("telegram", false);
    expect(login).toEqual({ phase: "login", source: "telegram" });

    expect(addAppsBack(login)).toEqual(launcher);
    expect(addAppsBack(launcher)).toEqual(ADD_APPS_CLOSED);
    expect(addAppsBack(ADD_APPS_CLOSED)).toEqual(ADD_APPS_CLOSED);
  });

  it("opens manage for a connected source and back returns to the launcher", () => {
    const manage = addAppsPick("discord", true);
    expect(manage).toEqual({ phase: "manage", source: "discord" });
    expect(addAppsBack(manage)).toEqual(addAppsLauncher());
  });

  it("closes from every phase without keeping a source", () => {
    expect(addAppsClose()).toEqual(ADD_APPS_CLOSED);
  });
});

describe("add-apps header", () => {
  it("shows exactly one title at rest in every open state", () => {
    const states = [
      addAppsLauncher(),
      addAppsPick("instagram", false),
      addAppsPick("discord", true),
    ];
    for (const state of states) {
      const header = addAppsHeader(state.phase, state.source);
      const visible =
        Number(header.launcher) + Number(header.detail !== null);
      expect(visible).toBe(1);
    }
  });

  it("names the picked source in a body and the launcher title otherwise", () => {
    expect(addAppsHeader("launcher", null)).toEqual({
      launcher: true,
      detail: null,
    });
    expect(addAppsHeader("login", "instagram")).toEqual({
      launcher: false,
      detail: "instagram",
    });
    expect(addAppsHeader("manage", "telegram")).toEqual({
      launcher: false,
      detail: "telegram",
    });
  });

  it("has no title when the window is closed", () => {
    expect(addAppsHeader("closed", null)).toEqual({
      launcher: false,
      detail: null,
    });
  });
});

describe("add-apps source classification", () => {
  it("lists connected sources by having at least one account", () => {
    const accounts = [account("telegram"), account("discord", "error")];
    expect(connectedSources(accounts)).toEqual(["telegram", "discord"]);
    expect(notConnectedSources(accounts)).toEqual([
      "slack",
      "matrix",
      "instagram",
      "facebook",
      "snapchat",
      "sms",
    ]);
  });

  it("treats a single account of any status as connected", () => {
    expect(connectedSources([account("slack", "disconnected")])).toEqual([
      "slack",
    ]);
  });

  it("never offers WhatsApp as a tile", () => {
    expect(ADD_APP_SOURCES).not.toContain("whatsapp");
    const accounts = [account("whatsapp")];
    expect(connectedSources(accounts)).toEqual([]);
    expect(notConnectedSources(accounts)).toEqual(ADD_APP_SOURCES);
  });

  it("partitions every tile exactly once", () => {
    const accounts = [account("matrix"), account("facebook", "connecting")];
    const connected = connectedSources(accounts);
    const rest = notConnectedSources(accounts);
    expect([...connected, ...rest].sort()).toEqual([...ADD_APP_SOURCES].sort());
    expect(connected.filter((source) => rest.includes(source))).toEqual([]);
  });
});

describe("add-apps launcher entries", () => {
  it("offers WhatsApp exactly once, in the section matching the bridge", () => {
    expect(launcherSources([], false, "connected")).toEqual([]);
    expect(launcherSources([], false, "disconnected")[0]).toBe("whatsapp");
    expect(launcherSources([], true, "connected")[0]).toBe("whatsapp");
    expect(launcherSources([], true, "disconnected")).not.toContain("whatsapp");
  });

  it("partitions every source into exactly one section", () => {
    const accounts = [account("telegram"), account("facebook", "error")];
    for (const whatsappConnected of [false, true]) {
      for (const smsConnected of [false, true]) {
        const connected = launcherSources(
          accounts,
          whatsappConnected,
          "connected",
          smsConnected,
        );
        const rest = launcherSources(
          accounts,
          whatsappConnected,
          "disconnected",
          smsConnected,
        );
        expect([...connected, ...rest].sort()).toEqual([...SOURCE_IDS].sort());
        expect(connected.filter((source) => rest.includes(source))).toEqual([]);
        expect(connected.includes("sms")).toBe(smsConnected);
        expect(rest.includes("sms")).toBe(!smsConnected);
      }
    }
  });

  it("counts WhatsApp from the bridge, other sources from accounts", () => {
    expect(sourceConnected("whatsapp", [], false)).toBe(false);
    expect(sourceConnected("whatsapp", [], true)).toBe(true);
    expect(sourceConnected("telegram", [account("telegram")], false)).toBe(
      true,
    );
    expect(sourceConnected("telegram", [], false)).toBe(false);
  });

  it("counts SMS from the phone gateway, not from accounts", () => {
    expect(sourceConnected("sms", [], false, false)).toBe(false);
    expect(sourceConnected("sms", [], false, true)).toBe(true);
    expect(sourceConnected("sms", [account("sms")], false, false)).toBe(false);
  });
});

describe("worst account status", () => {
  it("returns null with no accounts", () => {
    expect(worstAccountStatus([])).toBeNull();
  });

  it("keeps error above every other state", () => {
    expect(
      worstAccountStatus([
        account("telegram", "connected"),
        account("discord", "error"),
        account("slack", "connecting"),
      ]),
    ).toBe("error");
  });

  it("ranks disconnected above connecting and connected", () => {
    expect(
      worstAccountStatus([
        account("telegram", "connected"),
        account("discord", "connecting"),
        account("slack", "disconnected"),
      ]),
    ).toBe("disconnected");
  });

  it("reports connected when everything is healthy", () => {
    expect(
      worstAccountStatus([account("telegram"), account("discord")]),
    ).toBe("connected");
  });

  it("ranks a bare status list the same way", () => {
    expect(worstStatus([])).toBeNull();
    expect(worstStatus(["connected", "connecting", "error"])).toBe("error");
    expect(worstStatus(["connected", "disconnected"])).toBe("disconnected");
  });
});

describe("morph geometry", () => {
  const screen = { width: 400, height: 800 };
  const anchor = { x: 20, y: 300, width: 360, height: 56 };

  it("starts exactly on the button rect", () => {
    const geometry = morphGeometry(0, anchor, screen);
    expect(geometry.scaleX).toBeCloseTo(360 / 400);
    expect(geometry.scaleY).toBeCloseTo(56 / 800);
    expect(geometry.borderRadius).toBe(12);
    // The scaled surface's top-left corner sits on the button's corner.
    const left = (screen.width - screen.width * geometry.scaleX) / 2 +
      geometry.translateX;
    const top = (screen.height - screen.height * geometry.scaleY) / 2 +
      geometry.translateY;
    expect(left).toBeCloseTo(anchor.x);
    expect(top).toBeCloseTo(anchor.y);
    expect(screen.width * geometry.scaleX).toBeCloseTo(anchor.width);
    expect(screen.height * geometry.scaleY).toBeCloseTo(anchor.height);
  });

  it("ends as the untouched full screen", () => {
    expect(morphGeometry(1, anchor, screen)).toEqual({
      scaleX: 1,
      scaleY: 1,
      translateX: 0,
      translateY: 0,
      borderRadius: 0,
    });
  });

  it("clamps progress outside the 0–1 range", () => {
    expect(morphGeometry(-2, anchor, screen)).toEqual(
      morphGeometry(0, anchor, screen),
    );
    expect(morphGeometry(3, anchor, screen)).toEqual(
      morphGeometry(1, anchor, screen),
    );
  });

  it("survives a zero-sized screen without NaN", () => {
    const geometry = morphGeometry(0.5, anchor, { width: 0, height: 0 });
    for (const value of Object.values(geometry)) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("grows monotonically from the button to the screen", () => {
    const half = morphGeometry(0.5, anchor, screen);
    expect(half.scaleX).toBeGreaterThan(360 / 400);
    expect(half.scaleX).toBeLessThan(1);
    expect(half.borderRadius).toBeGreaterThan(0);
    expect(half.borderRadius).toBeLessThan(12);
  });
});

describe("content reveal", () => {
  it("stays hidden while the surface is still morphing", () => {
    expect(contentReveal(0)).toEqual({ opacity: 0, translateY: 8 });
    expect(contentReveal(0.75)).toEqual({ opacity: 0, translateY: 8 });
  });

  it("is fully in place at the end", () => {
    expect(contentReveal(1)).toEqual({ opacity: 1, translateY: 0 });
  });

  it("fades and lifts monotonically", () => {
    const mid = contentReveal(0.875);
    expect(mid.opacity).toBeCloseTo(0.5);
    expect(mid.translateY).toBeCloseTo(4);
    expect(contentReveal(0.8).opacity).toBeLessThan(contentReveal(0.9).opacity);
  });
});

describe("OTP paste chip", () => {
  it("offers a bare 4–8 digit clipboard code into an empty field", () => {
    expect(otpPasteOffer("123456", "")).toBe("123456");
    expect(otpPasteOffer(" 1234\n", "")).toBe("1234");
    expect(otpPasteOffer("12345678", "")).toBe("12345678");
  });

  it("stays quiet for anything that is not a short code", () => {
    expect(otpPasteOffer(null, "")).toBeNull();
    expect(otpPasteOffer("", "")).toBeNull();
    expect(otpPasteOffer("123", "")).toBeNull();
    expect(otpPasteOffer("123456789", "")).toBeNull();
    expect(otpPasteOffer("12 34 56", "")).toBeNull();
    expect(otpPasteOffer("hello 123456", "")).toBeNull();
    expect(otpPasteOffer("+420701123456", "")).toBeNull();
  });

  it("never offers to overwrite typed text", () => {
    expect(otpPasteOffer("123456", "12")).toBeNull();
    expect(otpPasteOffer("123456", "123456")).toBeNull();
  });
});

describe("stagger caps", () => {
  it("caps tile stagger at six steps of 18 ms", () => {
    expect(tileDelay(0)).toBe(0);
    expect(tileDelay(2)).toBe(36);
    expect(tileDelay(6)).toBe(108);
    expect(tileDelay(30)).toBe(108);
  });

  it("caps field stagger at four steps of 20 ms", () => {
    expect(fieldDelay(0)).toBe(0);
    expect(fieldDelay(3)).toBe(60);
    expect(fieldDelay(10)).toBe(80);
  });
});
