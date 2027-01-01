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
 * The tuple is a plain `[os, browserName, version]` array shared by indexed
 * access and iteration:
 * - `validate-connection.js` indexes it: `browser[1]` containing "Android"
 *   selects the Android user agent, omits `webInfo`, and registers
 *   `DeviceProps.PlatformType.ANDROID_PHONE` with `DeviceProps.os=browser[0]`.
 * - `companion-reg-client-utils.js` destructures it for the pairing hello and
 *   QR data. For `[deviceName, "Android", androidVersion]`,
 *   `getPairingCodePlatform` presents `Android (<deviceName>)`; the service
 *   patch (`patches/baileys+7.2.3.patch`) keeps `companion_platform_id` at
 *   Chrome (1), the id WhatsApp's pairing-code validator accepts, while QR
 *   data keeps the existing companion index mapping (`OTHER_WEB_CLIENT`, 9).
 *
 * `deviceName` is what WhatsApp shows as the linked-device label
 * (`Android (ppipac)` by default); `androidVersion` stays in the version slot.
 */
export function whatsAppBrowserTuple(
  browser: WhatsAppBrowser,
  androidVersion: string = DEFAULT_ANDROID_VERSION,
  deviceName: string = DEFAULT_DEVICE_NAME,
): [string, string, string] {
  if (browser === "web") return Browsers.ubuntu("Chrome");
  return [deviceName, "Android", androidVersion];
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
