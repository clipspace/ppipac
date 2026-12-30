import {
  Browsers,
  buildPairingQRData,
  generateLoginNode,
  generateRegistrationNode,
  getPairingCodePlatform,
  proto,
} from "baileys";
import { describe, expect, it, vi } from "vitest";

import { loadConfig } from "../src/config.js";
import type { BridgeConfig } from "../src/config.js";
import type { LoggerLike } from "../src/events.js";
import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import {
  storedPlatformIsBusiness,
  storedPlatformLooksAndroid,
  storedPlatformLooksWeb,
  whatsAppBrowserTuple,
} from "../src/whatsapp/browser.js";
import { testConfig, waitFor } from "./helpers.js";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  ws: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  relayMessage: ReturnType<typeof vi.fn>;
  readMessages: ReturnType<typeof vi.fn>;
  sendPresenceUpdate: ReturnType<typeof vi.fn>;
  groupMetadata: ReturnType<typeof vi.fn>;
  requestPairingCode: ReturnType<typeof vi.fn>;
  signalRepository: {
    lidMapping: { getPNForLID: ReturnType<typeof vi.fn> };
  };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  config: undefined as Record<string, unknown> | undefined,
  socket: undefined as FakeSocket | undefined,
  handlers: new Map<string, (payload: unknown) => void>(),
  wsHandlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = (config: Record<string, unknown>) => {
    state.config = config;
    const socket: FakeSocket = {
      ev: {
        on: (event, handler) => {
          state.handlers.set(event, handler);
        },
      },
      ws: {
        on: (event, handler) => {
          state.wsHandlers.set(event, handler);
        },
      },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: "420777000000@s.whatsapp.net", id: "SENT", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      relayMessage: vi.fn(async () => "RELAYED"),
      readMessages: vi.fn(async () => {}),
      sendPresenceUpdate: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({
        id: "120363041208266147@g.us",
        subject: "group",
        participants: [],
      })),
      requestPairingCode: vi.fn(async () => "ABCDEFGH"),
      signalRepository: {
        lidMapping: { getPNForLID: vi.fn(async () => null) },
      },
      user: { id: "420777000000@s.whatsapp.net" },
      end: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
    };
    state.socket = socket;
    return socket;
  };
  return {
    ...actual,
    default: makeWASocket,
    makeWASocket,
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 0] as [number, number, number],
      isLatest: true,
    }),
  };
});

function context(
  config: BridgeConfig,
  options: {
    events?: BridgeEventPayload[];
    warnings?: Array<Record<string, unknown>>;
    infos?: Array<Record<string, unknown>>;
    onQr?: (qr: { qr: string; expires_at: string }) => void;
    onPairingCode?: (code: { code: string; phone_number: string }) => void;
    logger?: LoggerLike;
  } = {},
): SessionContext {
  const events = options.events ?? [];
  return {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config,
    logger: options.logger ?? {
      debug: () => {},
      info: (record: Record<string, unknown>) => {
        options.infos?.push(record);
      },
      warn: (record: Record<string, unknown>) => {
        options.warnings?.push(record);
      },
      error: () => {},
    },
    server: {
      getCreds: async () => null,
      saveCreds: async () => {},
      deleteCreds: async () => {},
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      listMissingMedia: async () => [],
    } as unknown as SessionContext["server"],
    callbacks: {
      onQr: options.onQr ?? (() => {}),
      onPairingCode: options.onPairingCode ?? (() => {}),
      onStatus: () => {},
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

describe("WA_BROWSER config", () => {
  it("defaults to the existing web companion identity", () => {
    const config = loadConfig({});
    expect(config.whatsappBrowser).toBe("web");
    expect(config.whatsappAndroidVersion).toBe("13");
    expect(config.whatsappDeviceName).toBe("ppipac");
  });

  it("accepts android via WA_BROWSER and the WA_PAIRED_AS alias", () => {
    expect(loadConfig({ WA_BROWSER: "android" }).whatsappBrowser).toBe("android");
    expect(loadConfig({ WA_PAIRED_AS: "Android" }).whatsappBrowser).toBe("android");
    expect(loadConfig({ WA_BROWSER: "web" }).whatsappBrowser).toBe("web");
    expect(
      loadConfig({ WA_BROWSER: "  ", WA_PAIRED_AS: "android" }).whatsappBrowser,
    ).toBe("android");
    expect(
      loadConfig({ WA_BROWSER: " ", WA_PAIRED_AS: "  " }).whatsappBrowser,
    ).toBe("web");
  });

  it("rejects unknown browser values instead of silently pairing as web", () => {
    expect(() => loadConfig({ WA_BROWSER: "chrome" })).toThrow(/WA_BROWSER/);
  });

  it("reads the Android version and rejects malformed values", () => {
    expect(
      loadConfig({ WA_BROWSER: "android", WA_ANDROID_VERSION: "14" })
        .whatsappAndroidVersion,
    ).toBe("14");
    expect(
      loadConfig({ WA_BROWSER: "android", WA_ANDROID_VERSION: "14.0" })
        .whatsappAndroidVersion,
    ).toBe("14.0");
    expect(() =>
      loadConfig({ WA_BROWSER: "android", WA_ANDROID_VERSION: "android" }),
    ).toThrow(/WA_ANDROID_VERSION/);
  });

  it("ignores malformed WA_ANDROID_VERSION when the web browser is selected", () => {
    const config = loadConfig({
      WA_BROWSER: "web",
      WA_ANDROID_VERSION: "not-a-version",
    });
    expect(config.whatsappBrowser).toBe("web");
    expect(config.whatsappAndroidVersion).toBe("13");
  });

  it("reads WA_DEVICE_NAME for Android pairings and defaults to ppipac", () => {
    expect(
      loadConfig({ WA_BROWSER: "android" }).whatsappDeviceName,
    ).toBe("ppipac");
    expect(
      loadConfig({ WA_BROWSER: "android", WA_DEVICE_NAME: "  " })
        .whatsappDeviceName,
    ).toBe("ppipac");
    expect(
      loadConfig({ WA_BROWSER: "android", WA_DEVICE_NAME: "  My Phone_2  " })
        .whatsappDeviceName,
    ).toBe("My Phone_2");
    expect(
      loadConfig({ WA_BROWSER: "android", WA_DEVICE_NAME: "ppipac-13" })
        .whatsappDeviceName,
    ).toBe("ppipac-13");
  });

  it("rejects malformed WA_DEVICE_NAME for Android pairings", () => {
    for (const bad of [
      "bad(name)",
      "bad/name",
      "bad\nname",
      "-starts-with-dash",
      "x".repeat(33),
    ]) {
      expect(() =>
        loadConfig({ WA_BROWSER: "android", WA_DEVICE_NAME: bad }),
      ).toThrow(/WA_DEVICE_NAME/);
    }
  });

  it("keeps web pairing unchanged regardless of WA_DEVICE_NAME", () => {
    const config = loadConfig({
      WA_BROWSER: "web",
      WA_DEVICE_NAME: "custom name (ignored)",
    });
    expect(config.whatsappDeviceName).toBe("ppipac");
  });
});

describe("WhatsApp browser tuple", () => {
  it("keeps the web tuple exactly as before", () => {
    expect(whatsAppBrowserTuple("web")).toEqual(Browsers.ubuntu("Chrome"));
  });

  it("announces Android identity while registering companion_platform_id Chrome", () => {
    const browser = whatsAppBrowserTuple("android", "14");
    // Indexed access is what validate-connection reads. Index 0 becomes
    // DeviceProps.os and the linked-device display name.
    expect(browser[0]).toBe("ppipac");
    expect(browser[1]).toBe("Android");
    expect(browser[2]).toBe("14");
    expect(Array.isArray(browser)).toBe(true);
    // Iteration/destructuring is what the pairing helpers read.
    expect([...browser]).toEqual(Browsers.ubuntu("Chrome"));
    // Pairing-code helpers destructure (iteration), so the wire request keeps
    // the validated Chrome (Ubuntu) identity; WhatsApp shows Android (ppipac)
    // from DeviceProps.os/platformType in the registration payload instead.
    expect(getPairingCodePlatform(browser)).toEqual({
      id: "1",
      display: "Chrome (Ubuntu)",
    });
    expect(
      buildPairingQRData("ref", "noise", "identity", "adv", browser),
    ).toMatch(/,1$/);
  });

  it("uses a custom linked-device name without changing Android classification", () => {
    const browser = whatsAppBrowserTuple("android", "13", "My Phone");
    expect(browser[0]).toBe("My Phone");
    expect(browser[1]).toBe("Android");
    expect([...browser]).toEqual(Browsers.ubuntu("Chrome"));
    expect(getPairingCodePlatform(browser)).toEqual({
      id: "1",
      display: "Chrome (Ubuntu)",
    });
    expect(
      buildPairingQRData("ref", "noise", "identity", "adv", browser),
    ).toMatch(/,1$/);
    const registration = generateRegistrationNode(
      {
        registrationId: 1,
        signedPreKey: {
          keyId: 1,
          keyPair: { public: Buffer.alloc(32), private: Buffer.alloc(32) },
        },
        signedIdentityKey: { public: Buffer.alloc(32), private: Buffer.alloc(32) },
      } as never,
      {
        version: [2, 3000, 0] as [number, number, number],
        browser,
        syncFullHistory: true,
      } as never,
    );
    const deviceProps = proto.DeviceProps.decode(
      registration.devicePairingData?.deviceProps ?? new Uint8Array(),
    );
    expect(deviceProps.os).toBe("My Phone");
    expect(deviceProps.platformType).toBe(
      proto.DeviceProps.PlatformType.ANDROID_PHONE,
    );
  });

  it("produces an Android login/registration payload with no webInfo", () => {
    const browser = whatsAppBrowserTuple("android", "13");
    const config = {
      version: [2, 3000, 0] as [number, number, number],
      browser,
      syncFullHistory: true,
    };
    const login = generateLoginNode("420777000000@s.whatsapp.net", config as never);
    expect(login.userAgent?.platform).toBe(
      proto.ClientPayload.UserAgent.Platform.ANDROID,
    );
    expect(login.webInfo ?? undefined).toBeUndefined();

    const registration = generateRegistrationNode(
      {
        registrationId: 1,
        signedPreKey: {
          keyId: 1,
          keyPair: { public: Buffer.alloc(32), private: Buffer.alloc(32) },
        },
        signedIdentityKey: { public: Buffer.alloc(32), private: Buffer.alloc(32) },
      } as never,
      config as never,
    );
    expect(registration.userAgent?.platform).toBe(
      proto.ClientPayload.UserAgent.Platform.ANDROID,
    );
    expect(registration.webInfo ?? undefined).toBeUndefined();
    const deviceProps = proto.DeviceProps.decode(
      registration.devicePairingData?.deviceProps ?? new Uint8Array(),
    );
    expect(deviceProps.os).toBe("ppipac");
    expect(deviceProps.platformType).toBe(
      proto.DeviceProps.PlatformType.ANDROID_PHONE,
    );
  });

  it("classifies stored pair-success platforms for mismatch hints", () => {
    expect(storedPlatformIsBusiness("smba")).toBe(true);
    expect(storedPlatformIsBusiness("smbi")).toBe(true);
    expect(storedPlatformIsBusiness("android")).toBe(false);
    expect(storedPlatformLooksAndroid("android")).toBe(true);
    expect(storedPlatformLooksWeb("chrome")).toBe(true);
    expect(storedPlatformLooksWeb("web")).toBe(true);
    expect(storedPlatformLooksWeb("android")).toBe(false);
  });
});

describe("socket and pairing flow browser selection", () => {
  it("creates the socket with the default web browser", async () => {
    state.config = undefined;
    state.handlers.clear();
    const session = new BaileysWhatsAppAdapter().createSession(
      context(testConfig({ whatsappBrowser: "web" })),
    );
    try {
      await session.start();
      expect(state.config?.browser).toEqual(Browsers.ubuntu("Chrome"));
    } finally {
      await session.stop();
    }
  });

  it("creates the Android socket and uses it for phone-number pairing", async () => {
    state.config = undefined;
    state.handlers.clear();
    const warnings: Array<Record<string, unknown>> = [];
    const codes: Array<{ code: string; phone_number: string }> = [];
    const session = new BaileysWhatsAppAdapter().createSession(
      context(testConfig({ whatsappBrowser: "android", whatsappAndroidVersion: "13" }), {
        warnings,
        onPairingCode: (code) => codes.push(code),
      }),
    );
    try {
      await session.start({ phoneNumber: "+420 777 000 000" });
      const browser = state.config?.browser as unknown as string[];
      expect(browser[0]).toBe("ppipac");
      expect(browser[1]).toBe("Android");
      const update = state.handlers.get("connection.update");
      if (update === undefined) throw new Error("connection.update not wired");
      update({ qr: "pairing-qr-ref" });
      await waitFor(() => codes.length === 1);
      expect(state.socket?.requestPairingCode).toHaveBeenCalledWith(
        "420777000000",
      );
      expect(codes[0]).toMatchObject({
        code: "ABCDEFGH",
        phone_number: "+420777000000",
      });
      expect(
        warnings.some((warning) =>
          String(warning["msg"] ?? warning).includes("experimental Android companion"),
        ) ||
          warnings.some((warning) => "androidVersion" in warning),
      ).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("creates the Android socket with a custom device name for new pairings", async () => {
    state.config = undefined;
    state.handlers.clear();
    const warnings: Array<Record<string, unknown>> = [];
    const session = new BaileysWhatsAppAdapter().createSession(
      context(
        testConfig({
          whatsappBrowser: "android",
          whatsappAndroidVersion: "14",
          whatsappDeviceName: "ppipac test",
        }),
        { warnings },
      ),
    );
    try {
      await session.start();
      const browser = state.config?.browser as unknown as string[];
      expect(browser[0]).toBe("ppipac test");
      expect(browser[1]).toBe("Android");
      expect(browser[2]).toBe("14");
      expect([...(state.config?.browser as unknown as string[])]).toEqual(
        Browsers.ubuntu("Chrome"),
      );
      expect(
        warnings.some((warning) => warning["deviceName"] === "ppipac test"),
      ).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("emits the QR for the Android socket in the QR pairing flow", async () => {
    state.config = undefined;
    state.handlers.clear();
    const qrs: Array<{ qr: string }> = [];
    const session = new BaileysWhatsAppAdapter().createSession(
      context(testConfig({ whatsappBrowser: "android" }), {
        onQr: (qr) => qrs.push(qr),
      }),
    );
    try {
      await session.start();
      const update = state.handlers.get("connection.update");
      if (update === undefined) throw new Error("connection.update not wired");
      update({ qr: "qr-for-scan" });
      await waitFor(() => qrs.length === 1);
      expect(qrs[0]?.qr).toBe("qr-for-scan");
      const browser = state.config?.browser as unknown as string[];
      expect(browser[1]).toBe("Android");
    } finally {
      await session.stop();
    }
  });

  it("exposes the base pino level through the Baileys/WASM logger wrapper and child", async () => {
    state.config = undefined;
    state.handlers.clear();
    const calls: string[] = [];
    const makeLogger = (bindings?: Record<string, unknown>): LoggerLike => ({
      level: "warn",
      debug: () => {},
      info: () => {
        calls.push(`info:${String(bindings?.module ?? bindings?.class ?? "root")}`);
      },
      warn: () => {
        calls.push(`warn:${String(bindings?.module ?? bindings?.class ?? "root")}`);
      },
      error: () => {},
      child: (childBindings) => makeLogger(childBindings),
    });
    const session = new BaileysWhatsAppAdapter().createSession(
      context(testConfig(), { logger: makeLogger() }),
    );
    try {
      await session.start();
      const logger = state.config?.logger as Record<string, unknown> & {
        level: string;
        child: (bindings: Record<string, unknown>) => { level: string };
      };
      expect(logger.level).toBe("warn");
      const noise = logger.child({ class: "ns" });
      expect(noise.level).toBe("warn");
      // WASM reads `.level` as a string and calls these methods with pino's
      // (obj, msg?) signature; none may throw or pass an undefined level.
      expect(typeof noise.level).toBe("string");
      logger.warn({}, "wasm level check");
      logger.child({ class: "wantlog" }).warn({}, "child log check");
      expect(calls).toContain("warn:baileys");
      expect(calls).toContain("warn:wantlog");
    } finally {
      await session.stop();
    }
  });
});
