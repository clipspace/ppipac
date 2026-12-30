import { Browsers } from "baileys";

/**
 * Companion identity announced to WhatsApp when opening the socket.
 *
 * - `web` (default): `Browsers.ubuntu("Chrome")`, the long-standing identity.
 *   WhatsApp withholds view-once media from web-class companions since
 *   November 2026, delivering only an unavailable stub.
 * - `android`: experimental Android companion identity (Baileys PR #2201).
 *   Reported to receive view-once media again, but requires a fresh pairing
 *   and is rejected by WhatsApp Business accounts.
 */
export type WhatsAppBrowser = "web" | "android";

export const DEFAULT_ANDROID_VERSION = "13";
export const DEFAULT_DEVICE_NAME = "ppipac";

const DEVICE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/;

/**
 * Validate the linked-device label (`WA_DEVICE_NAME`). WhatsApp shows it as
 * the value in parentheses next to the companion type, so keep it short and
 * limited to printable name characters (no quotes, slashes or control chars).
 */
export function isValidDeviceName(value: string): boolean {
  return DEVICE_NAME_PATTERN.test(value);
}

/**
 * Build the browser tuple handed to `makeWASocket`.
 *
 * For Android we cannot use plain `Browsers.android(version)`: Baileys derives
 * `companion_platform_id` by destructuring the tuple and mapping the browser
 * name (`lib/Utils/companion-reg-client-utils.js`). `"Android"` is not in the
 * web-client map, so it becomes `OTHER_WEB_CLIENT` (9), which WhatsApp rejects
 * for pairing codes with `bad-request` (Baileys #3210) and which Business
 * accounts reject outright (#2782). Indexed access is what
 * `validate-connection.js` reads to pick the Android user agent and
 * `DeviceProps.PlatformType.ANDROID_PHONE`; iteration is what the pairing
 * helpers destructure. Yielding the Chrome tuple on iteration keeps the
 * companion platform id at Chrome (1) while registration still claims Android.
 *
 * For Android pairing, index 0 is also what Baileys writes to
 * `DeviceProps.os` and what WhatsApp renders as the linked-device label:
 * `["13", "Android", ""]` shows up as "Android (13)", while the default
 * `[deviceName, "Android", androidVersion]` shows up as "Android (ppipac)".
 * Keep index 1 containing `"Android"` or the companion falls back to web.
 */
export function whatsAppBrowserTuple(
  browser: WhatsAppBrowser,
  androidVersion: string = DEFAULT_ANDROID_VERSION,
  deviceName: string = DEFAULT_DEVICE_NAME,
): [string, string, string] {
  if (browser === "web") return Browsers.ubuntu("Chrome");
  const companion = Browsers.ubuntu("Chrome");
  const tuple: [string, string, string] = [deviceName, "Android", androidVersion];
  Object.defineProperty(tuple, Symbol.iterator, {
    configurable: true,
    // Non-enumerable so JSON logging still prints the real indexed tuple.
    enumerable: false,
    value: () => companion[Symbol.iterator](),
  });
  return tuple;
}

/** `creds.platform` from a pair-success node is `smba`/`smbi` for Business. */
export function storedPlatformIsBusiness(platform: string | undefined): boolean {
  return platform === "smba" || platform === "smbi";
}

export function storedPlatformLooksAndroid(
  platform: string | undefined,
): boolean {
  return platform !== undefined && platform.toLowerCase().includes("android");
}

/** Best-effort: pair-success platform names are server-defined, not a schema. */
export function storedPlatformLooksWeb(platform: string | undefined): boolean {
  if (platform === undefined) return false;
  const value = platform.toLowerCase();
  return (
    value === "web" ||
    value.startsWith("web") ||
    ["chrome", "firefox", "safari", "edge", "opera", "desktop", "electron", "ubuntu", "windows", "mac os"].some(
      (name) => value.includes(name),
    )
  );
}
